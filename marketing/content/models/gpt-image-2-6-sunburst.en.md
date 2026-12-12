---
model: gpt image 2.6 sunburst
name: GPT Image 2.6 Sunburst
maker: OpenAI
released: "2026-11-04"
checkedAt: "2026-12-12"
headline: "OpenAI’s flagship precision GPT Image 2.6 tier, #1 on AA-Image-T2I v2.1 (1,266 Elo), built for dense typography and 16-ref editing."
description: "GPT Image 2.6 Sunburst in Nomi: #1 AA-Image-T2I v2.1 Elo (1,266), #2 Image Editing (1,211), 16 reference images, and packaging typography prompts."
verdict: "Ranking #1 on AA-Image-T2I v2.1 (1,266 Elo) and #2 on Image Editing (1,211 Elo), GPT Image 2.6 Sunburst is the top choice for dense commercial typography, packaging layouts, and final hero frames."
bestFor:
  - Packaging comps, editorial posters, and brand campaigns requiring crisp multi-line typography
  - Complex multi-object compositing and multi-turn edits across up to 16 reference images
  - Final production deliverables where lighting physics, shadows, and label legibility cannot slip
notFor:
  - High-volume rough brainstorming where Flare or Nano Banana 3 delivers faster and cheaper exploration
  - Nomi exposes 1K–4K raster output, quality tiers, complexity (low/medium/high), batch n (1–4), output_format (png/jpeg/webp), background, moderation, nsfw_check, and headless mask_url/markup_url (mutually exclusive); GIF, SVG, output_compression, and safety_identifier are not wired yet
  - Not for 8K upscaling (pick Nano Banana 3 for 8K)
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 1
    elo: 1266
    ci: 13
    votes: 6003
    variant: max
    summary: Leads overall Dec 2026 text-to-image rankings with top-tier prompt adherence and typography stability.
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 2
    rankRange: [1, 4]
    elo: 1211
    ci: 13
    votes: 7206
    variant: max
    summary: "Places #2 on editing evaluations with strong spatial preservation across iterative rounds."
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 5
    elo: 980.4
    ciLow: 962.8
    ciHigh: 1000.9
    winRate: 49.79
    votes: 2425
    summary: "Ranks #5 on Higgsfield’s community blind image arena, reflecting different aesthetic weighting than Artificial Analysis."
cases:
  - title: Multi-Line Packaging Typography Flat-Lay
    scenario: Render both a crisp serif headline and clean uppercase subtext on product packaging with zero text garbling
    settings: Text-to-Image · 4:5 · 4K · quality high
    prompt: |
      Editorial studio overhead flat-lay of a matte cobalt-blue botanical serum box and frosted dropper bottle on travertine stone. Crisp serif headline printed on the box reads "NOCTURNE BOTANICALS" with subtext "CELLULAR NIGHT ELIXIR - 30ML". Sharp directional morning window shadows, zero extra text, ultra-clean commercial photography.
  - title: 16-Ref Multi-Object Commercial Compositing
    scenario: Combine distinct product and surface references while keeping brand label typography razor-sharp
    settings: Edit · 16:9 · 4K · quality high · Multi-Ref
    prompt: |
      Place the matte ceramic skincare jar from Image 1 beside the brushed brass tray from Image 2 on wet dark basalt stone. Keep the jar label typography "VELVET NIGHT" sharp and legible. Soft diffused skylight from upper left, natural wet reflections, photorealistic editorial photography.
faqs:
  - q: How does GPT Image 2.6 Sunburst differ from Flare?
    a: "Sunburst is the precision flagship tier (#1 AA-Image-T2I v2.1 at 1,266 ± 13 Elo, #2 Editing at 1,211 ± 13 Elo) tuned for complex spatial layouts and fine typography; Flare (#2 T2I at 1,228 ± 11 Elo) trades a bit of max complexity for faster draft speed."
  - q: Why does Nomi set quality to medium by default?
    a: Upstream docs specify that auto quality reserves at the max tier upfront; Nomi defaults to medium so you explicitly pick high, xhigh, or max when finalizing deliverables.
  - q: Can I use transparent backgrounds and multiple reference images in Nomi?
    a: Yes—Nomi exposes background selection (auto, transparent, opaque), 1K/2K/4K output, and up to 16 image_ref slots directly on the card.
relatedModels:
  - gpt-image-2-6-flare
  - nano-banana-3
  - gpt-image-2
  - seedream-5-0-pro
sources:
  - title: ChatGPT Images 2.6 System Card (OpenAI, 2026-11-04)
    url: https://deploymentsafety.openai.com/chatgpt-images-2-6
  - title: OpenAI Image Prompting Guide
    url: https://developers.openai.com/api/docs/guides/image-prompting
  - title: GPT Image 2.6 API Reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md
  - title: Artificial Analysis Text-to-Image Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/editing
  - title: Higgsfield Image Arena Leaderboard
    url: https://higgsfield.ai/arena/image
---

## What’s new

- **#1 overall Text-to-Image fidelity**: Released November 4, 2026, Sunburst prioritizes spatial reasoning, legible small text, and multi-object accuracy to lead `AA-Image-T2I v2.1`.
- **Five quality steps plus alpha background**: Nomi exposes `low`, `medium`, `high`, `xhigh`, and `max` quality along with explicit `transparent` background output.
- **16-image editing stability**: Holds product geometry, material grain, and typography steady across multi-turn edits.

## What it’s good for

- Packaging layouts, posters, and editorial key art requiring reliable spelling and typography hierarchy.
- Multi-reference commercial product compositing up to 4K.
- Generating final hero keyframes inside Nomi before animating shots with video models.

## Prompting tips

- **Quote every line of in-image copy**: Distinguish headline and subtext explicitly and add `"zero extra text"`.
- **State preservation constraints first in edits**: Repeat label copy, lighting direction, and camera angle when revising details.
- **Step up quality intentionally**: Draft layout checks at `medium` before moving to `high` or `max` for finals.

```text
Luxury minimalist studio hero shot of an amber glass perfume flacon on fluted dark limestone. Printed serif label reads "SOLSTICE NO. 04" centered cleanly in warm gold foil. Crisp window blind shadows, zero extra text, photorealistic editorial photography.
```

## Known limits

- `xhigh` and `max` tiers render slower and cost noticeably more per image than Flare or Nano Banana 3.
- Nomi exposes `complexity` (`low`/`medium`/`high`), `n` (`1–4`), `output_format` (`png`/`jpeg`/`webp`, restricted to `png`/`webp` when `background` is `transparent`), `moderation`, `nsfw_check`, and mutually exclusive headless `mask_url`/`markup_url`; `gif`/`svg`, `output_compression`, and `safety_identifier` are not wired yet.
- Caps at `4K` output (use Nano Banana 3 for `8K` upscaling).
