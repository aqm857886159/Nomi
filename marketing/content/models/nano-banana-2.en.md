---
model: nano banana 2
name: Nano Banana 2
maker: Google DeepMind
released: "2026-02-26"
checkedAt: "2026-12-12"
headline: Google's image model with Pro-level generation and editing at Flash speed, taking up to 14 reference images.
description: "Nano Banana 2 in Nomi: 4 supported providers, 71 aspect ratios and pixel sizes, 14 reference images, AA-Image v2.1 benchmarks, and Nano Banana 3 comparison."
verdict: Battle-tested across 4 Nomi providers (Kie.ai, APIMart, fal.ai, Runway Dev) with 71 aspect ratios and 14 references, Nano Banana 2 remains a dependable high-speed workhorse for 1K–4K production; step up to Nano Banana 3 for 8K upscales.
bestFor:
  - High-availability 1K–4K production across 4 Nomi API providers without single-vendor bottlenecks
  - Ultra-wide website headers and skyscraper banners using 71 supported aspect ratios and pixel presets (4:1, 8:1, 1:8, 21:9)
  - Search-grounded infographics, localized marketing posters, and 14-reference product consistency edits
notFor:
  - No 8K upscaling or layer decomposition (choose Nano Banana 3 when 8K or stricter HEX lock is needed)
  - Infographic numbers and chart labels still require human factual verification
  - Very small background faces and rare calligraphic scripts can soften or misspell
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 16
    rankRange: [15, 17]
    elo: 1145
    ci: 10
    votes: 17309
    variant: Gemini 3.1 Flash Image
    summary: "Places #16 on the current AA-Image-T2I v2.1 scale (17,309 samples); sibling checkpoint Nano Banana 2.1 ranks #11 (1,171 ± 11 Elo) and Nano Banana 3 ranks #5 (1,212 ± 14 Elo)."
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 21
    rankRange: [18, 25]
    elo: 1127
    ci: 11
    votes: 18001
    variant: Gemini 3.1 Flash Image
    summary: "Places #21 on AA Image Editing v2.1 across 18,001 samples, backed by 4-provider availability for daily edits."
cases:
  - title: 21:9 Hero Banner with Negative Space
    scenario: Keep warm-beige copy safe space on the left while lighting a commercial kettle on the right
    settings: Text-to-Image · 21:9 · 2K · Multi-Vendor
    prompt: |
      A minimalist 21:9 e-commerce hero banner with clean matte warm-beige negative space on the left half and a crisp studio shot of an anodized aluminum pour-over kettle on the right half. Soft directional morning window light, subtle shadows, photorealistic commercial photography.
  - title: 9:16 Vertical Social Ad with Bold Headline
    scenario: Render legible display typography above a condensation-beaded insulated bottle
    settings: Text-to-Image · 9:16 · 2K
    prompt: |
      A vibrant 9:16 vertical social media ad. Centered on a wet dark slate rock stands a matte cobalt insulated water bottle beaded with fresh condensation. Bold, clean sans-serif headline typography near the top reads "STAY HYDRATED". Crisp studio rim light, photorealistic.
  - title: Multi-Turn Product Location & Label Swap
    scenario: Move a studio bottle onto a sunlit oak counter while updating the printed label copy
    settings: Edit · 4:5 · 2K · 1 Reference Image
    prompt: |
      Keep the bottle shape, cap, and camera angle from the reference image identical. Move the scene from the studio backdrop onto a sunlit Scandinavian oak kitchen counter with soft plants out of focus behind it, and update the front label text to read "EDITION 2.0".
faqs:
  - q: Why still use Nano Banana 2 now that Nano Banana 3 is available?
    a: Nano Banana 2 runs across 4 Nomi providers (Kie.ai, APIMart, fal.ai, and Runway Dev) and supports 71 aspect ratios and pixel presets, making it fast and resilient for everyday 1K–4K production.
  - q: What is the difference between nano-banana-2, nano-banana-2-lite, and nano-banana-2-1 in Nomi?
    a: "nano-banana-2 is the multi-vendor flagship (14 refs, 1K/2K/4K, #16 on AA-Image-T2I v2.1 at 1,145 ± 10 Elo); nano-banana-2-lite is Kie.ai’s value tier (10 refs); nano-banana-2-1 (APIMart) runs the updated 2.1 checkpoint (#11 on AA-Image-T2I v2.1 at 1,171 ± 11 Elo)."
  - q: How many reference images can Nano Banana 2 take in Nomi?
    a: Up to 14 image_ref inputs on nano-banana-2 and nano-banana-2-1 (10 on nano-banana-2-lite).
  - q: When should I upgrade to Nano Banana 3 instead?
    a: Switch to Nano Banana 3 when you need 8K upscaling, stricter brand HEX enforcement, or Gemini 3.6 Flash image reasoning.
relatedModels:
  - nano-banana-3
  - gpt-image-2-6-flare
  - gpt-image-2-6-sunburst
  - seedream-5-0-pro
sources:
  - title: Nano Banana 2 model page (Google DeepMind official)
    url: https://deepmind.google/models/gemini-image/flash/
  - title: Nano Banana 2 prompting guide (Google DeepMind official)
    url: https://deepmind.google/models/gemini-image/prompt-guide/
  - title: Introducing Nano Banana 2 in the Gemini app (Google Workspace Updates official blog, 2026-02-26)
    url: https://workspaceupdates.googleblog.com/2026/02/introducing-nano-banana-2-in-gemini-app.html
  - title: Nano Banana 2 API reference (Kie.ai)
    url: https://docs.kie.ai/market/google/nanobanana2.md
  - title: Artificial Analysis Text-to-Image Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing Leaderboard
    url: https://artificialanalysis.ai/image/leaderboard/editing
---

## What’s new

- **Its official developer/API name is Gemini 3.1 Flash Image**: Nano Banana 2 is what it's called in the Gemini app and other consumer products; Google positions it as "Pro-level image generation and editing, Flash-level speed."
- **Keeps up to 5 characters and 14 objects consistent**: it maintains people's likeness and object details across a single workflow, good for a series of images that need the same character or product to keep reappearing.
- **Pulls in real-world information before drawing**: Google says it draws on Gemini's knowledge base plus real-time web search results for more accurate renderings — useful for infographics and data visuals that need to be factually right.
- **Upscales to 2K/4K in seconds**: upscaling is built in, so there's no separate tool needed after generation.

## What it’s good for

- Series of product or character shots that need the same face, product or details to stay consistent across images.
- Posters, marketing material and infographics that need accurate, legible text baked into the image — Google also positions it for translating and localizing that text.
- The same image reformatted for different platforms, by adjusting the aspect ratio to fit the placement.

## Prompting tips

- **Cover five elements**: style (illustration/photo/watercolor…), subject (appearance, clothing, pose), setting (location + atmosphere), action (what's happening), and composition (shot type + angle) — the more detail you give, the closer the result gets to what you pictured.
- **Use one of the five official editing moves**: swap the character, adjust the composition (a new angle), change the action, swap the setting, or rethink the style — pick one at a time and describe exactly what should change.
- **Put on-image text in quotes**: quote the words you want rendered and pair them with a typography note, like "bold sans-serif" or "neon cursive."
- **Name your characters and objects when using reference images**: upload clear references and give people or objects consistent names in the prompt so they stay recognizable across generations.
- **Ask directly for multiple variations**: e.g. "three different product photography styles" or "four color palettes," to get several versions in one pass.
- **State aspect ratio and intended use together**: e.g. "vertical social post" or "widescreen backdrop," and use the 2K/4K upscale option when you need the extra resolution.

```text
Illustration style. Subject: an orange cat named "Mochi" wearing a vintage dive mask and a yellow
raincoat. Setting: a seaside town at dawn, cobblestone streets, light fog. Action: Mochi is pushing
a small bicycle toward a lighthouse. Composition: medium shot, slightly high angle.
Hand-lettered text in the upper left reads "Good Morning." Vertical 9:16, for a social media poster.
```

## Known limits

- **Small faces, exact spelling and fine detail can still go wrong**: Google states the model can struggle with small faces, accurate spelling, and fine details in images.
- **Infographics can get misread**: when generating infographics or data visualizations, it can sometimes misinterpret the underlying information.
- **Advanced edits are less reliable**: masked editing, major lighting changes (like day to night), or blending multiple images can sometimes produce unnatural results, per Google.
