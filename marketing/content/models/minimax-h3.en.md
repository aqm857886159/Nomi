---
model: minimax h3
name: MiniMax H3
maker: MiniMax
released: "2026-07-31"
checkedAt: "2026-12-15"
headline: MiniMax's multimodal video model — text, images, video and audio can all be references, with native stereo sound and up to 2K output. Also known as Hailuo 3.
description: "MiniMax H3 in Nomi: 2K In-Context Regeneration, public video benchmarks, structured <d> dialogue prompts, omni-refs, and H3-Max vs H3."
bestFor:
  - Legible storefront signs, brand packaging typography, and sharp 2K textures via In-Context Regeneration
  - Structured screenplay prompting separating <d>[Language]</d> dialogue, overall_soundscape, and non_diegetic_music
  - Multimodal motion/identity transfer across up to 9 images, 3 videos, and 3 audio clips
notFor:
  - APIMart clips cap at 15 s (4–15 s, 768P / 2K); Metaso AI runs 4–30 s across 480p / 512p / 768P / 1080p / 2K (2K still caps at 15 s)
  - In Nomi, native stereo audio runs on minimax-h3 via APIMart and Metaso AI while minimax-h3-max is configured without audio
  - First/last frames cannot be combined with omni-reference slots; unisolated sound cues outside overall_soundscape may be spoken aloud
evaluation:
  - benchmark: aa-video-t2v
    variant: 768p
    summary: Strong prompt adherence and crisp in-frame signage rendering on text-to-video tasks.
  - benchmark: aa-video-i2v
    variant: 768p
    summary: Dependable keyframe-anchored motion and multimodal reference transfer.
  - benchmark: aa-video-editing
    variant: 768p
    summary: Driven by unified multimodal instruction understanding for localized video edits.
  - benchmark: higgsfield-video
    summary: Trails its instruction-focused standing in community blind voting; test high-res redraw on signage shots.
cases:
  - title: Structured Ramen Shop Dialogue & Neon Sign
    scenario: Keep spoken dialogue, foley ambience, and score strictly separated while rendering crisp signage
    settings: Text-to-Video · 16:9 · 5 s · 2K · APIMart Audio On
    prompt: |
      integrated_multimodal_description:
      [Shot 1] (00:00.000 - 00:05.000) Live-action, cinematic. A close-up tracking shot inside a bustling Tokyo ramen shop at night. Steam billows from a ceramic bowl. A chef places a soft-boiled egg cut in half onto the noodles. A clean sign on the back wall reads "MIDNIGHT RAMEN" in crisp white English letters. Speaker (S1) leans in and whispers, <d>[English] This is the best spot in the city.</d>

      overall_soundscape: Heavy hiss of boiling broth, bubbling water, faint murmurs of patrons and clinking chopsticks.
      non_diegetic_music: Low-fi ambient jazz instrumental with warm vinyl crackle.
  - title: First-Frame Sports Car Coastal Roll (Ready for 2K Regeneration)
    scenario: Anchor framing to Picture 1 at 0.00s for smooth motion, ready to upgrade from 768P to 2K
    settings: First Frame · 16:9 · 6 s · 768P -> 2K Regeneration
    prompt: |
      How the reference pictures align with the target video - Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video.

      integrated_multimodal_description:
      [Shot 1] Live-action, commercial style. Starting exactly from the framing and subject in Picture 1, a vintage yellow sports car accelerates smoothly down a sun-drenched coastal highway. The camera tracks steadily alongside the passenger window.

      overall_soundscape: Roaring vintage engine, tires humming against asphalt, rushing coastal wind.
      non_diegetic_music: Upbeat driving indie-rock synth bassline.
faqs:
  - q: How do minimax-h3, minimax-h3-max, and minimax-h3-regeneration differ in Nomi?
    a: minimax-h3 is the flagship omni-modal model (APIMart supports 768P/2K and 4–15 s with native audio; Metaso AI supports 480p/512p/768P/1080p/2K and 4–30 s with 2K capped at 15 s, plus standalone H3-Context-IR refinement); minimax-h3-max is the high-throughput 480P/768P/1080P variant (5–15 s, audio disabled in Nomi); minimax-h3-regeneration upgrades existing 768P drafts to 2K via In-Context Regeneration.
  - q: Why did my character speak my sound-effect note out loud?
    a: Always wrap spoken dialogue inside <d>[Language] ... </d> tags and keep ambient foley inside overall_soundscape (or write N/A if silent) to prevent dialogue/SFX bleed.
  - q: How does 2K In-Context Regeneration differ from standard upscaling?
    a: Rather than running a blind pixel super-resolver, H3 feeds the 768p draft back through its multimodal transformer with prompt context to re-draw crisp text, faces, and fabrics while locking the audio waveform.
  - q: Are MiniMax H3 weights open source?
    a: MiniMax published H3-Base open weights on Hugging Face, while H3-Context-IR and 2K In-Context Regeneration remain hosted API capabilities.
relatedModels:
  - kling-3-0
  - seedance-2-5
  - wan-3-0
  - magi-2
sources:
  - title: "MiniMax H3: An Open Model Breaking the Boundaries Between Tasks and Modalities (MiniMax official blog, 2026-07-31)"
    url: https://www.minimax.io/blog/minimax-h3
  - title: MiniMax H3 Model Card & Weights (Hugging Face)
    url: https://huggingface.co/MiniMaxAI/MiniMax-H3
  - title: Video Generation (MiniMax official API docs)
    url: https://platform.minimax.io/docs/guides/video-generation
  - title: MiniMax H3 API reference (Kie.ai)
    url: https://docs.kie.ai/market/minimax-h3/text-to-video
  - title: MiniMax H3 API Docs (Metaso AI)
    url: https://metaso.cn/minimax-h3/api-docs/llms.txt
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

Compared with MiniMax's earlier Hailuo 01 and 02 generations:

- **One model spans tasks that used to need several**: text-to-video, image-to-video, first-and-last-frame, subject reference, and motion reference used to be separate specialized models. H3 folds them into one model — you just describe the relationship between your reference material and the target clip in plain language.
- **Native stereo sound**: generated clips come with synchronized stereo audio built in, with no separate dubbing pass required.
- **Native multi-shot support**: multi-shot data was part of pretraining from the start, so a single generation can naturally contain several shots.
- **Direct 2K output**: instead of bolting on a super-resolution module, H3 regenerates its own low-resolution output in context — MiniMax says this recovers fine detail, like small text, that conventional upscaling tends to lose.

## What it’s good for

- Polished short-form pieces that need a strong finish: opening titles, product-site videos, animated posters.
- Advertising and e-commerce — MiniMax names these directly as target use cases for H3.
- Complex creative work that blends a reference video's camera move, a reference image's character, and a reference audio track's voice in one shot.

## Prompting tips

- **Describe the relationship between your references in one sentence**, e.g. "match the camera move from video 1, and have the character in image 2 lip-sync to audio 3" — there's no fixed task template to fill in.
- **Set an explicit aspect ratio for pure text-to-video** (it isn't adaptive there); in reference mode you can leave it on adaptive.
- **Use bracketed camera tags** like [pan] or [zoom] right after the relevant description to control camera movement.
- **References have three separate caps**: up to 9 reference images, up to 3 reference video clips (2–15s each, 15s total), and up to 3 reference audio clips (15s total).
- **For a complex prompt you're unsure how to phrase, run it through MiniMax's H3-Context-IR endpoint first** to expand it into a more detailed, structured prompt before generating.
- **Prompts can run up to 7,000 characters** — more headroom than most video models, so you can be specific.

```text
Text-to-video, 16:9, 2K, 10 seconds.
Match the Hitchcock zoom from reference video 1; have the girl in reference image 2 lip-sync to the melody in reference audio 3.
[push in] slowly from a wide shot to a close-up on her face as the lighting shifts from backlit to front-lit.
Setting: an old cinema stage, red curtains, warm yellow spotlights.
```

## Known limits

- MiniMax said at launch that the model's multimodal understanding still has room to grow.
- MiniMax also noted the current model size still caps some capabilities, and visual detail in certain scenes can still be improved.
- First-and-last-frame mode and multimodal reference mode can't be combined in the same request.
