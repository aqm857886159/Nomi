---
name: pixverse-official-guide
description: "Official PixVerse V6/V7 video prompting guide covering text-to-video, image-to-video, reference-guided (@image1/@video1/@audio1), multi-shot timing, continuous takes, sound/dialogue cues, and Mondo poster composition. Use when writing, expanding, or diagnosing PixVerse video prompts."
license: MIT
metadata:
  nomi:
    version: 1.0.0
    selectable-in-workbench: true
    tools: []
    required-providers: []
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: PixVerse 官方提示词指南
        en: PixVerse official prompt guide
      summary:
        zh-CN: PixVerse V6/V7 官方视频提示词指南：分镜时间段、一镜到底、@ 素材引用、表演与物理光影技法及海报构图参考。
        en: Official PixVerse V6/V7 prompting guide for shot timing, continuous takes, @ references, performance/lighting craft, and poster composition.
      creatorSummary:
        zh-CN: "PixVerse 官方视频写法指南：分段节奏、一镜到底、参考引用、表演光影与海报构图。"
        en: "Official PixVerse guide for shot timing, continuous takes, references, lighting, and poster framing."
      appliesTo:
        - video
        - image
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/PixVerseAI/skills/blob/e58a7dee1eb9fe1f8a980c669e935bccdcbb12a6/skills/capabilities/pixverse-v7-prompting/SKILL.md
        revision: e58a7dee1eb9fe1f8a980c669e935bccdcbb12a6
        author: PixVerse
        changes: >-
          Replaced frontmatter with Nomi metadata.nomi.library (indexTier: search-only), added a note that runtime limits
          follow the model selected in Nomi, and stripped the upstream CLI wrapper, auth pairing, task management,
          scripts/, and PowerShell examples. Also dropped the CLI snippet from references/seedance-prompt-optimize.md
          and removed hardcoded output-language wording from the body.
        evidence:
          - https://github.com/PixVerseAI/skills/blob/e58a7dee1eb9fe1f8a980c669e935bccdcbb12a6/skills/capabilities/pixverse-v7-prompting/SKILL.md
          - https://github.com/PixVerseAI/skills/blob/e58a7dee1eb9fe1f8a980c669e935bccdcbb12a6/LICENSE
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/environments/12-electric-dream-solitary-glow.png
---

> Nomi: Duration, aspect ratio, resolution, audio, and reference-asset limits follow the parameters of the model selected in Nomi. This pack contains prompt methodology only (no PixVerse CLI commands).

# PixVerse V7 Prompting

Turn the user's idea or draft into a V7 prompt that describes what is seen and heard, in time order.

## Rules

1. Keep everything the user specified: subjects, actions, style, timing, references, and exact dialogue.
2. Keep the intended intensity and scale. "Thrilled", "epic", or "sparks flying" must stay big. Precise does not mean quiet.
3. Replace vague wording with visible detail: position, distance, direction, order, and end state. Drop quality tags such as "masterpiece" and "4K"; keep style words.
4. Add only details that serve the idea. Do not add characters, dialogue, or plot turns unless asked to develop the story. If a needed detail is missing, choose a plausible one and note it.
5. State whole-video requirements once at the start. Put momentary details in the shot where they happen.
6. Match length to content. One simple action needs a few sentences, not a shot list. If the user wants mood or spectacle, keep variety in shots and setting. Use a fixed camera or a single shot only when it serves the idea.
7. Keep dialogue in its original language.

Return the full prompt in one code block. Add a short note only for an assumption the user should check.

## Structure

```text
[Duration, aspect ratio, genre or style.]
[Who is where, and what happens.]
[Light, color, music, or continuous camera that applies throughout.]

shot1 | 0–X s
[Shot size, camera position, subject.] [Position, pose, gaze, key props.]
[Actions in order, with camera moves and sounds beside the action they belong to.]
[End state.]

shot2 | X–Y s
[Cut to: new camera position and what is seen first.] ...
```

- Include duration and aspect ratio only when known.
- Time ranges must be continuous and cover the full duration. Leave room for dialogue and pauses.
- Each shot label is a cut. Time ranges alone are not. For a continuous take, say "one continuous take" at the start and use time ranges without shot labels.
- Use the same name and identifying details for a person in every shot.
- Give each time range one main change. Put small details in a close-up or cut them.
- Everything described must be visible from the chosen shot size and angle. Otherwise reframe, move the camera, or cut.
- End the last shot with its final composition, hold, or fading sound.

## References

- **First frame:** name the subjects, but do not re-describe the image. Start from its existing pose and write what changes next.
- **Reference assets:** give each one a job and say what to keep or change. Number each type in the order supplied: `@image1`, `@video1`, `@audio1`.
- **Several people in one image:** identify them by position or appearance.

```text
Replace the woman's clothing in @video1 with the camel coat and pearl necklace from @image1.
Use the slow push-in from @video1 for the final shot.
The cat from @image1 performs the dance from @video1. Take only the movement and rhythm from @video1.
Match the music to the rhythm and instrumentation of @audio1. Use the voice in @audio2 for the woman.
```

## Sound and dialogue

- For each line, write the speaker, language, tone, and exact words in quotation marks, next to what the speaker is doing.
- State pauses and overlaps: "1 second after he finishes, she replies."
- Put short sounds beside the action that makes them. Say when music or ambience starts, fades, and ends.

## Techniques

Use only those the scene needs.

**Performance**
- **Big emotion:** let it build, then move the whole body. "She gasps, reads the line again, then screams, leaps up, and spins with the letter over her head."
- **Delayed reaction:** name the moment the pause starts and what the person does during it. "After his last word, she keeps facing the door, hand on the handle. 1.5 seconds later, she turns."
- **Hidden emotion:** keep the face steady and change one small action. "Her expression stays calm, but her fingertips slowly tighten, creasing the letter."
- **Mixed emotion:** say which part of the face changes and which stays. "The first tear falls while the corners of her mouth are still raised."

**Space and continuity**
- **Position across cuts:** use one distinctive landmark visible in both shots. "He still stands by the pillar with the red rope, now facing the camera."
- **Movement across cuts:** state the distance left with marks the viewer can count, such as steps or tiles. "Cut to beside the door. The last three stone steps are in front of her."
- **Depth:** say what covers what, and where it reappears. "She passes behind the pillar, fully hidden, then her red sleeve emerges on its right."
- **Reveal:** separate what the character sees from what the camera sees. "The back of the photo faces the camera. He freezes, then turns it to reveal a white lighthouse."

**Camera**
- **Tracking lag:** describe the gap between subject and frame edge. "He accelerates and the gap ahead shrinks to a sliver, then the camera catches up and it reopens."
- **Orbit side:** name a feature the camera passes. "Orbit along the side with the silver stripe, stopping directly behind the heel."
- **Focus:** give the cue to start and the latest moment to be sharp. "Focus shifts to her as the card slides out. Her face is sharp before her name is read."
- **Combined moves:** at each turn, state where the camera travels, where it points, and where the subject sits in frame. "Past the arch, the camera arcs right and rises while turning left to keep the red sail centered."

**Light and color**
- **Moving light:** give source, path, and width. "A narrow beam from the upper right sweeps left to right. When the middle emblem is lit, the left is dark again and the right is not yet lit."
- **Darkness:** say what stays visible at the darkest point. "The curtain's color is lost, but side light still traces its vertical folds."
- **Passing color:** say what returns to its original color. "As the gold light reaches the center, the feathers on the left are silver-white again."

**Motion**
- **Exact beat:** group the flowing action in one range and time the key moment, to 0.1 s if needed. "0–2.4 s: he tosses, catches, and lowers the shaker. 2.4 s: its base hits the bar with a crisp knock."
- **Decisive moment:** merge routine steps and give the key one its own sentence. "She already grips the key, but his fingers still hold the ring. A beat later, he lets go."
- **Weight and inertia:** show the delay at the start and what keeps moving at the stop. "The handle pulls taut before the case leaves the ground. When he stops, the tag swings on, then settles."

**Effects**
- **Spectacle:** show scale against something familiar and let the surroundings react. "The wave towers over the rooftops. Windows shatter, cars slide, and spray fills the frame."
- **Texture:** compare to a real material and say what shows through. "Dust like creased gold leaf. The engraving stays readable through its densest layer."
- **Breaking apart:** give the damage and the debris separate directions. "The moon crumbles from left to right. Its gold sand blows left."
- **Invisible force:** show objects reacting in sequence. "The nearest banner lifts first, then the next, down the street. When the farthest rises, the nearest has fallen."
- **Life cycle:** time the forming, hold, and fading, and state what remains. "0–2 s: a frost flower forms. 2–5 s: it holds. 5–7 s: it melts, leaving a thin wet trail."

## Fix a result

Find the first moment that differs from the intent. Change only the sentence that controls it and keep the rest.

- Wrong end state: rewrite the final position.
- Wrong pace: rewrite how the action starts, slows, or stops.
- Correct but hard to see: change the shot size or angle.

## References Library

- `references/prompt-enhance.md` — PixVerse V6 prompt enhancement rules
- `references/prompting-guide.md` — Cross-model prompt diagnosis checklist
- `references/prompt-contract.md` — Minimal-edit prompt contract
- `references/video-reference.md` — Reference-asset role & mapping patterns
- `references/seedance-prompt-optimize.md` / `seedance-vibe-creating.md` / `seedance-draft-final.md` — Official PixVerse-authored Seedance 2.0/2.5/2.6 reference guides
- `references/mondo-poster-*.md` — Mondo poster artist styles, composition patterns, and genre templates
