---
model: nano banana 3 ext
name: Nano Banana 3 Ext
maker: Google DeepMind (APIMart Ext)
released: "2026-12-08"
checkedAt: "2026-12-12"
headline: APIMart’s Ext route for Nano Banana 3, offering 1K–8K resolutions, 14 aspect ratios, and 14 reference images with tier-based settlement.
description: "Nano Banana 3 Ext in Nomi: differences from the standard Nano Banana 3 channel, 1K–8K specs, 10MB edit image limit, and copyable prompts."
verdict: Same generation quality as Nano Banana 3 routed via APIMart Ext (aspect_ratio field and per-resolution-tier settlement), ideal when you prefer predictable resolution-tier execution up to 8K.
bestFor:
  - Teams wanting predictable resolution-tier generation across 1K, 2K, 4K, and 8K outputs
  - Ultra-wide 1:4, 4:1, 1:8, 8:1, and 21:9 campaign banners using up to 14 reference images
  - Rapid 1K draft exploration followed by 4K or 8K final renders inside Nomi
notFor:
  - Reference images larger than 10MB in edit mode (use the standard nano-banana-3 route for up to 20MB per file)
  - Nomi wires Ext’s aspect_ratio, 1K–8K tiers, 14 refs, dedicated batch upscale mode (2K/4K/8K), background/output_format, thinking_level, edit-mode media_resolution, and web/image search; svg_layering is not wired yet, and Ext docs do not support n (>1) or mask_url
  - Not suitable for video or looping GIF generation
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 5
    rankRange: [3, 7]
    elo: 1212
    ci: 14
    votes: 5094
    variant: "Shared base: Nano Banana 3"
    summary: "Shares the Nano Banana 3 generation architecture ranked #5 overall in Dec 2026; no separate third-party benchmark exists specifically for the Ext wrapper route."
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 5
    rankRange: [5, 8]
    elo: 1189
    ci: 14
    votes: 4955
    variant: "Shared base: Nano Banana 3"
    summary: "Shared Nano Banana 3 base ranks #5 on AA Image Editing v2.1."
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 2
    elo: 1052.2
    ciLow: 1034.7
    ciHigh: 1068.8
    winRate: 57.37
    votes: 2333
    variant: "Shared base: Nano Banana 3"
    summary: "Shared Nano Banana 3 base ranks #2 on Higgsfield Image Arena (57.37% win rate)."
cases:
  - title: 14-Reference Product Consistency Edit
    scenario: Place an existing product consistently on a sunlit countertop across multiple angles
    settings: 4:5 · 2K · Edit (refs <= 10MB each)
    prompt: |
      Keep the exact matte black espresso grinder silhouette, brushed steel dial, and "BREW LAB" wordmark from the reference images. Place it on a warm oak countertop in soft morning window light, photorealistic editorial photography.
  - title: Exact Brand Palette Geometric Emblem
    scenario: Lock three exact HEX colors and clean uppercase display text into a flat emblem
    settings: 1:1 · 2K · Text-to-Image
    prompt: |
      A flat-fill vector-style circular emblem of a mountain ridge using exactly three flat colors (#0F172A, #38BDF8, #F8FAFC), sharp geometric edges, centered on a solid #0F172A background with crisp sans-serif text reading "ALPINE LABS".
faqs:
  - q: Does Nano Banana 3 Ext produce different image quality than Nano Banana 3?
    a: Output quality comes from the same Nano Banana 3 generation architecture with identical 1K–8K resolutions and 14 reference slots. They differ in API payload field (aspect_ratio vs size), provider settlement mode, and Ext’s 10MB per-image edit cap.
  - q: Does Nano Banana 3 Ext support batch upscaling or masks in Nomi?
    a: Yes for batch upscaling—Nomi exposes the dedicated promptless upscale mode (2K, 4K, or 8K across 1–14 input images). Ext’s upstream endpoint does not support mask_url or batch count n (>1), and svg_layering is not wired in Nomi yet.
relatedModels:
  - nano-banana-3
  - gpt-image-2-6-flare
  - nano-banana-2
sources:
  - title: Nano Banana 3 & Ext API Reference (APIMart, checked 2026-12-12)
    url: https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md
  - title: Google Official Nano Banana 3 Announcement (2026-12-08)
    url: https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/
  - title: Artificial Analysis Text-to-Image Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/editing
  - title: Higgsfield Image Arena Leaderboard
    url: https://higgsfield.ai/arena/image
---

## What’s new

- **Dedicated APIMart Ext pipeline**: Uses `aspect_ratio` alongside the same 14 aspect ratios plus `auto` and `1K / 2K / 4K / 8K` resolutions as the standard channel.
- **Resolution-tier billing structure**: Whereas the official `nano-banana-3` route settles dynamically by token count, `nano-banana-3-ext` follows per-resolution tier accounting on APIMart.
- **14-image edit consistency**: Accepts 1 to 14 reference images to anchor subjects, logos, and materials.

## What it’s good for

- Predictable resolution-stepped workflows from 1K drafts up to 8K final artwork.
- Ultra-wide web banners (`4:1`, `8:1`, `21:9`) and multi-reference product variations.
- Running side-by-side layout comparisons on Nomi’s canvas alongside GPT Image 2.6 Flare.

## Prompting tips

- **Keep edit reference files at or below 10MB**: Ext enforces a 10MB single-file cap in image edit mode.
- **Specify exact #RRGGBB HEX colors and quoted typography**: Explicit values tighten brand consistency.
- **State preservation requirements clearly**: Spell out lighting, angle, and background constraints to prevent unwanted re-lighting.

```text
Keep the product proportions, camera angle, and soft side-lighting identical to the reference image. Change the outer packaging sleeve color to #1E293B and print crisp silver typography reading "SERIES III" along the front edge.
```

## Known limits

- Edit reference files are capped at 10MB each on Ext (use `nano-banana-3` if you need up to 20MB per image).
- Nomi exposes `aspect_ratio`, `1K–8K`, dedicated promptless `upscale` mode (`2K`/`4K`/`8K`), `background`/`output_format`, `thinking_level`, edit-mode `media_resolution`, and search flags; `svg_layering` is not wired yet, and Ext’s API spec does not support `mask_url` or batch `n` (>1).
- Outputs still raster images only (no video or GIF animation).
