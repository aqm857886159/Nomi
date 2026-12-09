// GEO 生成器：输出根目录 marketing/llms.txt 与 marketing/llms-full.txt（符合 llmstxt.org 规范），
// 让 AI 搜索爬虫与回答引擎（GPTBot / OAI-SearchBot / ClaudeBot / PerplexityBot 等）直接读取结构化事实、公开网址与最新旗舰模型列表。
import { PRICE_CHECKED, REFERENCE_ONLY_ROWS, VERIFIED_PRICING_ROWS } from './prices.mjs'

export function renderLlmsTxt(siteData, runtimeFacts) {
  const base = String(runtimeFacts.siteUrl).replace(/\/$/, '')
  return `# Nomi

> Pro-grade AI video canvas. No subscription. Open source (AGPL-3.0-only), local-first desktop app for macOS and Windows that connects your own API keys (APIMart, Kie.ai, Volcano Engine Ark, ModelScope, OpenAI-compatible relays) or local ComfyUI.

## Core Pages
- [Homepage (zh-CN)](${base}/): No-subscription commercial AI video canvas, pricing table, interactive canvas demo, and direct desktop downloads.
- [Homepage (en)](${base}/en/): English overview of Nomi, pricing comparison, interactive shot canvas demo, and downloads.
- [10 Core Capabilities](${base}/features): Storyboard table, character/scene anchors, multi-version canvas, list view, sample mode & cost estimation, agent ask cards, two-tier permissions, external MCP & ComfyUI, @ asset mentions, and timeline MP4 export ([en](${base}/en/features)).
- [Transparent Pricing](${base}/pricing): Verified APIMart vs vendor pricing sheet (checked ${PRICE_CHECKED}), zero-subscription breakdown, and per-shot estimation rules ([en](${base}/en/pricing)).
- [FAQ (24 Q&As)](${base}/faq): High-intent answers on zero-subscription billing, ComfyUI workflows, MCP clients, local key storage, and explicit unsupported boundaries ([en](${base}/en/faq)).
- [Quickstart](${base}/quickstart): 4-step walkthrough from installation to your first exported MP4 ([en](${base}/en/quickstart)).
- [Documentation](${base}/docs): Full user guide including MCP integration for Claude Code, Codex, and Cursor ([en](${base}/en/docs)).

## Flagship Model Guides
- [Kling 3.0](${base}/models/kling-3-0): Native 4K, synced audio-video, multi-shot storyboard, element references ([en](${base}/en/models/kling-3-0)).
- [Seedance 2.5](${base}/models/seedance-2-5): Up to 30s multi-shot generation with 30 image + 10 video + 10 audio references ([en](${base}/en/models/seedance-2-5)).
- [Seedance 2.0](${base}/models/seedance-2-0): Multi-reference video model with 480p sample drafting and 4–15s clips ([en](${base}/en/models/seedance-2-0)).
- [Veo 3.1 Fast](${base}/models/veo3-1-fast-official): Google DeepMind 4/6/8s fast channel in 16:9 and 9:16 with toggleable sound ([en](${base}/en/models/veo3-1-fast-official)).
- [Nano Banana Pro (Gemini 3 Pro Image)](${base}/models/gemini-image-3-pro): Studio lighting, typography rendering, up to 4K multi-turn image editing ([en](${base}/en/models/gemini-image-3-pro)).
- [GPT Image 2](${base}/models/gpt-image-2): OpenAI image generation & editing up to 4K with transparent background output ([en](${base}/en/models/gpt-image-2)).
- [Suno V6](${base}/models/suno-v6): Vocal songs and instrumental underscoring dropped straight onto Nomi's timeline ([en](${base}/en/models/suno-v6)).

## Libraries & Source
- [Model Catalog (${siteData.models.length} models indexed)](${base}/models)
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
  return `${renderLlmsTxt(siteData, runtimeFacts)}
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
