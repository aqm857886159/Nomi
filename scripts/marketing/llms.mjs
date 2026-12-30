// GEO 生成器：输出根目录 marketing/llms.txt 与 marketing/llms-full.txt（符合 llmstxt.org 规范），
// 让 AI 搜索爬虫与回答引擎（GPTBot / OAI-SearchBot / ClaudeBot / PerplexityBot 等）直接读取结构化事实、公开网址与最新旗舰模型列表。
import { comparedModelCounts } from './library/compare-page.mjs'
import { publicModels } from './library/data.mjs'
import { PRICE_CHECKED, REFERENCE_ONLY_ROWS, VERIFIED_PRICING_ROWS } from './prices.mjs'
import { lessonIndex } from './watch-pages.mjs'

export function renderLlmsTxt(siteData, runtimeFacts, detailed = false) {
  const base = String(runtimeFacts.siteUrl).replace(/\/$/, '')
  const compared = comparedModelCounts(siteData)
  return `# Nomi

> Pro-grade AI video canvas. No subscription. Open source (AGPL-3.0-only), local-first desktop app for macOS and Windows that connects your own API keys (APIMart, Kie.ai, Volcano Engine Ark, ModelScope, OpenAI-compatible relays) or local ComfyUI.

## Core Pages
- [Homepage (zh-CN)](${base}/): No-subscription commercial AI video canvas, pricing table, interactive canvas demo, and direct desktop downloads.
- [Homepage (en)](${base}/en/): English overview of Nomi, pricing comparison, interactive shot canvas demo, and downloads.
- [10 Core Capabilities](${base}/features): Storyboard table, character/scene anchors, multi-version canvas, list view, sample mode & cost estimation, agent ask cards, two-tier permissions, external MCP & ComfyUI, @ asset mentions, and timeline MP4 export ([en](${base}/en/features)).
- [Transparent Pricing](${base}/pricing): Verified APIMart vs vendor pricing sheet (checked ${PRICE_CHECKED}), zero-subscription breakdown, and per-shot estimation rules ([en](${base}/en/pricing)).
- [AI Video Cost Calculator](${base}/tools/ai-video-cost-calculator): Interactive project-level cost estimator by format, shots, duration, retakes, video/keyframe/music models using verified APIMart public rates (${PRICE_CHECKED}) ([en](${base}/en/tools/ai-video-cost-calculator)).
- [Changelog](${base}/changelog): Reverse-chronological creator release notes for every Nomi desktop build with upgrade guidance and GitHub release links ([en](${base}/en/changelog)).
- [FAQ (24 Q&As)](${base}/faq): High-intent answers on zero-subscription billing, ComfyUI workflows, MCP clients, local key storage, and explicit unsupported boundaries ([en](${base}/en/faq)).
- [Nomi vs LibTV](${base}/alternatives/libtv): Side-by-side comparison with LibTV (platforms, storage, pricing structure, models, export, agents, teamwork) with a dated source for every LibTV fact and who each tool suits ([en](${base}/en/alternatives/libtv)).
- [Try Nomi Online](${base}/try): Read-only interactive browser demo of the Dusk Memory sample project with 6 walkthrough steps, public APIMart price previews, and zero API calls or charges ([en](${base}/en/try)).
- [Quickstart](${base}/quickstart): 4-step walkthrough from installation to your first exported MP4 ([en](${base}/en/quickstart)).
- [Documentation](${base}/docs): Full user guide including MCP integration for Claude Code, Codex, and Cursor ([en](${base}/en/docs)).

## Storyboarding lessons
${lessonIndex(base, detailed)}

## Flagship Model Guides & Comparison Hub
- [Model Comparison Hub](${base}/models/compare): Side-by-side matrix comparing ${compared.video} video models and ${compared.image} image models across duration, resolution, references, audio, and verified public benchmarks ([en](${base}/en/models/compare)).
- [HappyWan](${base}/models/happywan): Up to 45 s single-pass video with 70 multimodal refs (50 images + 10 videos + 10 audio) and native audio ([en](${base}/en/models/happywan)).
- [MAGI-2](${base}/models/magi-2): Sand AI 4–30 s 1080p audio-video generation with T2V and first/last frame support ([en](${base}/en/models/magi-2)).
- [Seedance 2.5](${base}/models/seedance-2-5): Up to 30 s multi-shot generation with 30 image + 10 video + 10 audio references and 4K output ([en](${base}/en/models/seedance-2-5)).
- [Wan 3.0](${base}/models/wan-3-0): Alibaba 2–30 s synchronized audio-video with 20 omni-references ([en](${base}/en/models/wan-3-0)).
- [Kling 3.0](${base}/models/kling-3-0): Native 4K, synced audio-video, multi-shot storyboard, element references ([en](${base}/en/models/kling-3-0)).
- [MiniMax H3](${base}/models/minimax-h3): 2K In-Context Regeneration, legible signage, and 12-asset omni-reference ([en](${base}/en/models/minimax-h3)).
- [Veo 3.1](${base}/models/veo-3-1): Google DeepMind 4/6/8 s Ingredients to Video in native 16:9 and 9:16 with 48kHz audio ([en](${base}/en/models/veo-3-1)).
- [Nano Banana 3](${base}/models/nano-banana-3): Google DeepMind 1K–8K image generation & editing with 14 reference images ([en](${base}/en/models/nano-banana-3)).
- [GPT Image 2.6 Sunburst](${base}/models/gpt-image-2-6-sunburst): OpenAI flagship precision image & typography model with 16 references ([en](${base}/en/models/gpt-image-2-6-sunburst)).
- [GPT Image 2.6 Flare](${base}/models/gpt-image-2-6-flare): OpenAI fast-iteration 1K–4K image generation & editing with 16 references ([en](${base}/en/models/gpt-image-2-6-flare)).
- [Nano Banana 2](${base}/models/nano-banana-2): Fast multi-vendor 1K–4K image generation across 71 aspect ratios and 14 references ([en](${base}/en/models/nano-banana-2)).
- [GPT Image 2](${base}/models/gpt-image-2): OpenAI image generation & editing up to 4K with transparent background output ([en](${base}/en/models/gpt-image-2)).
- [Suno V6.1](${base}/models/suno-v6-1): Vocal songs and instrumental underscoring dropped straight onto Nomi's timeline ([en](${base}/en/models/suno-v6-1)).

## Libraries & Source
- [Model Catalog (${publicModels(siteData).length} models indexed)](${base}/models)
- [Prompt Library](${base}/prompts)
- [Agent Skills (SKILL.md)](${base}/skills)
- [Full Markdown Reference (llms-full.txt)](${base}/llms-full.txt)
- [GitHub Repository (AGPL-3.0-only)](${runtimeFacts.repositoryUrl})
`
}

export function renderLlmsFullTxt(siteData, runtimeFacts) {
  const base = String(runtimeFacts.siteUrl).replace(/\/$/, '')
  const verifiedLines = VERIFIED_PRICING_ROWS.map((row) => `- ${row.label.en} (${row.label['zh-CN']}): Official ${row.official} -> APIMart ${row.apimart} (${row.unit}) [checked ${PRICE_CHECKED}]`).join('\n')
  const refLines = REFERENCE_ONLY_ROWS.map((row) => `- ${row.label.en} (${row.label['zh-CN']}): APIMart ${row.apimart} (${row.unit}) [checked ${PRICE_CHECKED}; no matched vendor rate]`).join('\n')
  return `${renderLlmsTxt(siteData, runtimeFacts, true)}
## Pricing & Cost Transparency (Checked ${PRICE_CHECKED})
Nomi itself is free and open source (AGPL-3.0-only) with zero subscription and zero platform surcharge.

### Official-Matched Rates (APIMart vs Vendor Public Pricing)
${verifiedLines}

### APIMart-Only Reference Rates
${refLines}

## Explicit Product Boundaries
- Precise lip sync / mouth synchronization: not supported yet.
- macOS package signing: not Apple notarized yet; users follow System Settings -> Privacy & Security -> Open Anyway on first launch.
- Connectivity: projects and encrypted API keys stay on local disk, but calling cloud AI models requires internet access (not an offline-only tool unless paired with local ComfyUI).
- Usage diagnostics: basic anonymous diagnostics are on by default in Mainland China and the US with an in-app notice and one-click off in Settings, ask-first in consent-required regions, and Agent conversations stay separate and opt-in outside the US (scrubbed locally before upload and deleted after 30 days).
- Platforms: macOS (Apple Silicon arm64 & Intel x64) and Windows (x64) desktop builds; no web canvas editor or mobile app.

## Key Technical Links
- Canonical Sitemap: ${base}/sitemap.xml
- Robots Policy: ${base}/robots.txt
`
}
