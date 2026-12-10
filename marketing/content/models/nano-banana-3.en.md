---
model: nano banana 3
name: Nano Banana 3
maker: Google DeepMind
released: "2026-12-08"
checkedAt: "2026-12-10"
headline: Google DeepMind’s precision image generation and editing model with 1K–8K output, 14 reference images, and exact HEX color/font control.
description: "Nano Banana 3 guide for Nomi: 1K–8K output, 14 reference images, AA-Image-T2I v2.1 #4 benchmarks, prompting rules, and copyable studio prompts."
verdict: "Ranked #4 overall on Artificial Analysis AA-Image-T2I v2.1 (1,212 ± 14 Elo), Nano Banana 3 combines exact brand HEX/font adherence with 8K upscaling and runs directly in Nomi via your own API key."
bestFor:
  - Production design assets needing crisp 8K upscales or extreme 1:4, 4:1, 1:8, 8:1, and 21:9 banners
  - "Brand-strict ad localization enforcing exact #RRGGBB HEX codes and named typography across 14 reference images"
  - E-commerce cutouts and UI icons requesting clean alpha isolation via prompt instructions
notFor:
  - Not a video or animated GIF generator (use Veo 3.1 / Seedance 2.5 for video)
  - Nomi exposes generation/editing, dedicated upscale mode (2K/4K/8K), batch count n (1–4), thinking_level, media_resolution (edit mode), background/output_format, Google Search/image search, and headless mask_url; layer_decomposition and SVG vector output are not wired yet
  - Avoid words like "checkerboard" or "gray and white grid" in transparency prompts or the model may draw a literal grid
evaluation:
  - source: Artificial Analysis AA-Image-T2I v2.1
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
    date: "2026-12-10"
    metric: "#4 overall · 1,212 ± 14 Elo (95% CI 1,198–1,226)"
    summary: Top-4 overall image quality in Dec 2026 with strong typography, brand palette lock, and high cost efficiency.
  - source: Artificial Analysis Image Editing v2.1
    url: https://artificialanalysis.ai/image/leaderboard/editing
    date: "2026-12-10"
    metric: Top contender on Editing leaderboard
    summary: Maintains layout and lighting integrity during multi-reference localized edits.
cases:
  - title: E-Commerce Hero Cutout on Clean Alpha
    scenario: Generate a shadow-free product asset ready for storefronts or storyboard compositing
    settings: 1:1 · 2K · Text-to-Image or Edit
    prompt: |
      A minimalist ceramic coffee mug in matte sage green (#7D9B76), isolated on a transparent background. Clean edges, no drop shadow, studio softbox lighting, three-quarter angle.
  - title: Campaign Poster Headline & Brand Color Swap
    scenario: Localize headline text and recolor a CTA badge to exact brand HEX while preserving backdrop and product lighting
    settings: 3:4 · 4K · 1 Reference Image
    prompt: |
      Swap the headline text to "SUMMIT 2026" in bold uppercase Futura font and recolor the primary CTA badge to exact hex code #1626C7, keeping the background texture, product lighting, and overall layout grid completely identical.
  - title: 8K Ultra-Wide Hero Banner with Copy Safe-Zone
    scenario: Generate an ultra-wide 21:9 header keeping clean dark negative space on the left for page typography
    settings: 21:9 · 8K · Text-to-Image
    prompt: |
      A minimalist 21:9 studio banner with clean matte charcoal (#141416) negative space on the left half and a precision anodized titanium camera lens on the right half. Soft directional rim light, photorealistic commercial photography.
faqs:
  - q: What is the difference between nano-banana-3 and nano-banana-3-ext in Nomi?
    a: Both run the same generation architecture with 1K–8K output and up to 14 reference images. The official route (nano-banana-3) uses the size field and settles by actual tokens (up to 20MB per ref image), while nano-banana-3-ext uses aspect_ratio and settles per resolution tier (up to 10MB per edit image).
  - q: How do I get a clean transparent background instead of a drawn checkerboard?
    a: Write "isolated on a transparent background" with "clean edges, no drop shadow" and avoid words like "checkerboard" or "gray and white grid".
  - q: Does Nano Banana 3 follow exact brand colors and fonts?
    a: "Yes. Specify exact #RRGGBB HEX codes and named font styles in your prompt alongside explicit preservation clauses for unchanged layout elements."
  - q: Are upscale, search, layer decomposition, and SVG export available inside Nomi’s built-in node?
    a: Nomi’s built-in node exposes 1K–8K resolution, 14 aspect ratios, 14 reference slots, dedicated upscale mode (2K–8K), batch count n (1–4, locked to 1 at 8K or when search is enabled), thinking_level, media_resolution in edit mode, background/output_format (PNG/JPEG), Google Search/image search, and headless mask_url. Layer decomposition (layer_decomposition) and SVG export are not wired as UI controls yet.
relatedModels:
  - nano-banana-3-ext
  - gpt-image-2-6-sunburst
  - gpt-image-2-6-flare
  - nano-banana-2
sources:
  - title: Google Official Nano Banana 3 Announcement (2026-12-08)
    url: https://blog.google/technology/ai/nano-banana-3-precise-creative-control-images/
  - title: Gemini API Image Generation Docs (Google AI for Developers)
    url: https://ai.google.dev/gemini-api/docs/image-generation
  - title: Nano Banana 3 API Reference (APIMart, checked 2026-12-10)
    url: https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md
  - title: Artificial Analysis Text-to-Image Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
---

## What’s new

- **Direct 8K output and extreme banner ratios**: Built on Gemini 3.6 Flash image architecture, Nano Banana 3 adds 8K generation (`8192×8192`) alongside 1K, 2K, and 4K, plus ultra-wide `1:4`, `4:1`, `1:8`, `8:1`, and `21:9` aspect ratios.
- **Exact HEX color and typography adherence**: Google highlights strict adherence to `#RRGGBB` color codes and named font styles during poster localization and layout edits.
- **14-image reference capacity**: Editing supports up to 14 reference images simultaneously so character identity, wardrobe, and studio lighting stay consistent across takes.

## What it’s good for

- High-resolution 8K print deliverables and ultra-wide web or retail banners.
- Campaign localization and brand-compliant swaps where background lighting and grid geometry must stay locked.
- Generating consistent character/product sheets in Nomi before animating shots with Veo 3.1 or Seedance 2.5.

## Prompting tips

- **Include explicit preservation clauses**: Google’s guide notes that vague edit prompts can trigger unintended relighting; spell out what must stay unchanged ("keeping background texture and lighting completely identical").
- **Pin brand palettes with HEX codes**: Writing `#1626C7` outperforms generic color adjectives.
- **Keep transparency prompts clean**: Ask for `"isolated on a transparent background"` without mentioning checkerboards or grids.

```text
Decompose this product studio scene visually and keep the product geometry, ceramic glaze texture, and studio rim lighting completely identical. Recolor the backdrop badge to exact hex #7DB4FF and update the center label text to "NOMI EDITION" in clean uppercase sans-serif.
```

## Known limits

- Outputs still images only (no video or looping GIF export).
- Nomi’s built-in node exposes aspect ratio, 1K–8K resolution, dedicated `upscale` mode (`2K`/`4K`/`8K`), batch `n` (`1–4`, constrained to `1` at `8K` or with search enabled), `thinking_level`, edit-mode `media_resolution`, `background`/`output_format` (`png`/`jpeg`), Google Search/image search, and headless `mask_url`; `layer_decomposition` and `svg` vector output are not wired as UI toggles yet.
- The official route caps reference images at 20MB each (64MB total per request).
