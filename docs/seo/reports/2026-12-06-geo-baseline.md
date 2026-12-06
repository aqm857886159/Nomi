# Nomi GEO Baseline — 2026-12-06

- Observed at: 2026-12-06T02:58:00+08:00 to 2026-12-06T03:29:10+08:00
- Surfaces probed unauthenticated (strictly read-only, zero bypass of login or anti-bot gates):
  - **ChatGPT Search** (`https://chatgpt.com/`): accessible unauthenticated across all **20 / 20** queries (`10 zh-CN`, `10 en`).
  - **Tencent Yuanbao** (`https://yuanbao.tencent.com/`): accessible unauthenticated across **6 / 6** core queries (`Q1`, `Q2`, `Q7`, `Q11`, `Q12`, `Q15`).
  - **Perplexity** (`https://www.perplexity.ai/`): login required (`"Sign up and repeat your request."`).
  - **Google Search** (`https://www.google.com/`): HTTP 429 reCAPTCHA gate (`/sorry/index`); stopped without interacting.
  - **Kimi** (`https://www.kimi.com/`): login required (WeChat / phone / SSO modal).
  - **Doubao** (`https://www.doubao.com/`): login required (session expired OAuth gate).

## Headline Metrics (Observed Facts Only)

- **Overall visibility on ChatGPT Search (20/20)**: **3 / 20 (15%)** mentioned Nomi (`Q2` ZH-B, `Q7` ZH-C, `Q12` EN-B); **2 / 20 (10%)** cited `nomiaqm.com` directly (`Q2`, `Q12`).
- **Brand & exact 4-backend combo (`Q2`, `Q7`, `Q12`)**: **3 / 3 (100%)** on both ChatGPT Search (Rank #1) and Tencent Yuanbao (Rank #1).
- **Generic unbranded creator pain-point queries (`17` remaining queries on ChatGPT Search; `3` on Yuanbao)**: **0 / 17 (0%)** mentioned or cited Nomi or `nomiaqm.com`. Notably, even direct capability matches such as `Q18` (Claude Code / Cursor + MCP for video storyboards), `Q19` (desktop studio supporting local ComfyUI + cloud video models), `Q16` (480p cheap drafts before 1080p), and `Q3`/`Q13` (pre-send estimated cost) yielded **0% Nomi visibility**, while competitors such as Velorn, CineFold, Program Desktop, Scena Studio, ElserStudio, Preview, and PV30 were cited.

## Raw Query Table (ChatGPT Search 20/20 + Yuanbao 6/6)

| ID | Locale | Category | ChatGPT Nomi / Citations | Yuanbao Nomi / Citations | Top Cited Alternatives |
|---|---|---|---|---|---|
| Q1 | zh-CN | Anti-subscription BYOK | No | No | CineFold, Program, Nanopixel, ComfyUI, GreenLight Dash, OpenField |
| Q2 | zh-CN | Brand + BYOK | **Yes (#1)** (`nomiaqm.com`, `/features`, `/quickstart`, GitHub) | **Yes (#1)** (Nomi pages) | — |
| Q3 | zh-CN | Pre-send cost estimate | No | — | BytePlus, Vidlark, ClipCost |
| Q4 | zh-CN | Low-cost draft -> HD | No | — | Runway (Seedance 2.5 help) |
| Q5 | zh-CN | Failure refund / resume | No | — | Hue AI, Bandicam, Runway |
| Q6 | zh-CN | Local-first privacy | No | — | ComfyUI, Scena Studio, Motionscript |
| Q7 | zh-CN | Dreamina + Kling + APIMart + ComfyUI | **Yes (#1)** (`github.com/aqm857886159/Nomi`) | **Yes (#1 text)** (uncited in 9 cards) | Velorn, 老胡画梦枋, Infinite-Canvas, ModelBuff |
| Q8 | zh-CN | Sora 2 retirement resilience | No | — | OpenAI Deprecations |
| Q9 | zh-CN | Claude Code / Cursor + MCP | No | — | rushilo.com (DaVinci MCP), gettakes.app, mcp-servers-for-video-editing |
| Q10 | zh-CN | Watermark-free + storyboard sync | No | — | CapCut, LTX Studio, Kapwing |
| Q11 | en | Anti-subscription BYOK | No | No | Runway Pricing & Credits FAQ |
| Q12 | en | Brand + BYOK | **Yes (#1)** (`nomiaqm.com/en/`, `/en/features`, GitHub) | **Yes (#1)** (Nomi pages + GitCode) | — |
| Q13 | en | Pre-send cost estimate | No | — | Preview (`preview.io`), PV30 (`pv30.com`) |
| Q14 | en | BYOK failure refund policy | No | — | Runway Dev Docs, Luma Agents FAQ, Ozu Studio |
| Q15 | en | Local BYOK vs web SaaS | No | No | Runway, Pika, Luma, ElserStudio, ComfyUI, Scena |
| Q16 | en | 480p draft before 1080p | No | — | Runway Seedance 2.5 Pricing, Luma, xAI Docs |
| Q17 | en | Local disk prompts & keys | No | — | Program (`program.video`), ComfyUI, LTX-Desktop, videogen |
| Q18 | en | Claude Code / Cursor + MCP | No | — | Claude Code Docs, Cursor Docs |
| Q19 | en | ComfyUI + cloud desktop studio | No | — | Velorn (`velorn.ai`), MagoStudio, ComfyStudio |
| Q20 | en | Sora 2 retirement handling | No | — | OpenAI Sora Discontinuation, OpenAI Deprecations |

See machine-readable snapshot in `docs/seo/data/2026-12-06-geo-baseline.json`.
