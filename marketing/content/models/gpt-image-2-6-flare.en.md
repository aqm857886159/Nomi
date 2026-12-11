---
model: gpt image 2.6 flare
name: GPT Image 2.6 Flare
maker: OpenAI
released: "2026-11-04"
checkedAt: "2026-12-12"
headline: "OpenAI’s speed-optimized GPT Image 2.6 tier ranked #2 on AA-Image-T2I v2.1 (1,228 Elo) with 1K–4K output, alpha background, and 16 refs."
description: "GPT Image 2.6 Flare in Nomi: #2 AA-Image-T2I v2.1 Elo (1,228), 16 reference images, alpha background control, and Change/Keep edit prompts."
verdict: "Ranked #2 on AA-Image-T2I v2.1 (1,228 ± 11 Elo) and built for fast interactive iteration, GPT Image 2.6 Flare lets you draft rapidly at medium quality in Nomi before promoting key frames to Sunburst."
bestFor:
  - Rapid interactive concepting, ad variations, and high-throughput commercial asset drafts
  - Clean product cutouts and compositing stills using Nomi’s explicit transparent background option
  - Drafting compositions quickly at medium quality before switching to Sunburst max for final typography
notFor:
  - "Ultra-dense multi-line packaging copy where #1-ranked GPT Image 2.6 Sunburst is stronger"
  - Nomi exposes 1K–4K raster output, quality tiers, complexity (low/medium/high), batch n (1–4), output_format (png/jpeg/webp), background, moderation, nsfw_check, and headless mask_url/markup_url (mutually exclusive); GIF, SVG, output_compression, and safety_identifier are not wired yet
  - Not suitable for 8K upscaling (pick Nano Banana 3 for 8K output)
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 2
    rankRange: [2, 4]
    elo: 1228
    ci: 11
    votes: 7907
    variant: max
    summary: "Places #2 overall right behind GPT Image 2.6 Sunburst in Dec 2026 while optimizing draft generation speed."
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 3
    rankRange: [1, 4]
    elo: 1207
    ci: 12
    votes: 7424
    variant: max
    summary: Top-3 image editing fidelity across multi-reference transformations.
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 6
    elo: 974.8
    ciLow: 956.5
    ciHigh: 992.0
    winRate: 47.94
    votes: 2415
    summary: "Ranks #6 on Higgsfield’s community blind image arena, complementing Artificial Analysis’s prompt- and layout-focused scale."
cases:
  - title: Change / Keep Street-Style Product Swap
    scenario: Swap a single accessory while locking pose, expression, lighting, and cobblestone background
    settings: Edit · 3:4 · 2K · quality medium · 1 Reference Image
    prompt: |
      Change: Replace the canvas tote bag on the model's shoulder with a structured cognac-leather crossbody bag with brushed brass hardware. Keep: The model's pose, facial expression, linen trench coat, overcast street lighting, shadows, and cobblestone background completely identical.
  - title: Clean Transparent-Background Studio Render
    scenario: Generate a shadow-free hero prop ready to composite onto Nomi storyboard cards
    settings: Text-to-Image · 1:1 · 2K · background transparent · quality medium
    prompt: |
      Minimalist matte olive aluminum travel tumbler centered in studio softbox lighting, subtle specular highlights, clean crisp silhouette, isolated on transparent background with no cast shadow on a ground plane.
faqs:
  - q: When should I choose GPT Image 2.6 Flare instead of Sunburst?
    a: "Pick Flare (#2 AA-Image-T2I v2.1) for faster turnaround during brainstorming, high-volume testing, and everyday visual edits; switch to Sunburst (#1) when dense typography or complex spatial precision is paramount."
  - q: Why does Nomi default quality to medium instead of auto on GPT Image 2.6?
    a: Upstream documentation notes that auto quality reserves at the highest max tier upfront; Nomi defaults to medium so you explicitly choose when to step up to high, xhigh, or max.
  - q: Does Nomi’s GPT Image 2.6 channel expose native GIF, SVG, or complexity controls?
    a: Nomi exposes complexity (low/medium/high), batch count n (1–4), png/jpeg/webp output_format (png/webp under transparent background), moderation, nsfw_check, and mutually exclusive headless mask_url/markup_url; animated GIF, SVG output, output_compression, and safety_identifier are not wired yet.
relatedModels:
  - gpt-image-2-6-sunburst
  - nano-banana-3
  - nano-banana-2
  - gpt-image-2
sources:
  - title: ChatGPT Images 2.6 System Card (OpenAI, 2026-11-04)
    url: https://deploymentsafety.openai.com/chatgpt-images-2-6
  - title: GPT Image 2.6 Flare Model Docs (OpenAI API)
    url: https://developers.openai.com/api/docs/models/gpt-image-2.6-flare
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

- **Top-2 quality with speed optimization**: Released on November 4, 2026 alongside Sunburst, Flare delivers faster interactive turnaround while placing #2 on `AA-Image-T2I v2.1` (1,228 ± 11 Elo).
- **16-reference capacity and explicit background modes**: Supports `low`, `medium`, `high`, `xhigh`, and `max` quality tiers plus `auto`, `transparent`, and `opaque` backgrounds directly in Nomi.
- **Wide banner ratios included**: Covers 15 ratios (`3:1`, `1:3`, `21:9`, `9:21`, etc.) plus `auto`.

## What it’s good for

- Fast creative brainstorming and multi-angle product exploration on Nomi’s canvas.
- Targeted e-commerce swaps using OpenAI’s `Change:` / `Keep:` structure.
- Generating crisp transparent-background props ready for downstream animation.

## Prompting tips

- **Use `Change:` / `Keep:` for edits**: Separate the modified object cleanly from lighting, camera, and pose constraints.
- **Put rendered copy inside quotes**: Specify font feel and placement explicitly.
- **Draft at `medium` first**: Validate framing and composition before stepping up to `high` or `max`.

```text
Studio overhead shot of a brushed silver mechanical watch resting on dark charcoal linen. Sharp directional key light, subtle metallic reflections, ultra-clean commercial catalog photography.
```

## Known limits

- For ultra-dense small text and final packaging comps, Sunburst holds a clearer precision edge.
- Nomi exposes `complexity` (`low`/`medium`/`high`), `n` (`1–4`), `output_format` (`png`/`jpeg`/`webp`, restricted to `png`/`webp` when `background` is `transparent`), `moderation`, `nsfw_check`, and mutually exclusive headless `mask_url`/`markup_url`; `gif`/`svg`, `output_compression`, and `safety_identifier` are not wired yet.
- Caps at `4K` resolution (pick Nano Banana 3 when 8K upscaling is needed).
