<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: Pro-grade AI video canvas. No subscription. The Nomi canvas with six generated shots." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Pro-grade AI video canvas. No subscription.</h1>

<p align="center">
  Connect your own relay, API key, or local ComfyUI. Go from script to final cut in one place and pay only the model channel you choose.<br />
  Open source (AGPL-3.0-only), local-first, for macOS and Windows.
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="#what-you-can-do">What's in v0.25.0</a> ·
  <a href="#mcp-and-developer-quickstart">MCP &amp; CLI</a> ·
  <a href="https://nomiaqm.com/en/">Website</a> ·
  <a href="https://nomiaqm.com/en/features">Features</a> ·
  <a href="https://nomiaqm.com/en/models">Models</a> ·
  <a href="https://nomiaqm.com/en/pricing">Pricing</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Quick start</a> ·
  <a href="https://nomiaqm.com/en/docs">Docs</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Release Notes</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit mirror</a> ·
  <a href="#community">Community</a>
  <br />
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Latest release" /></a>
  <a href="docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/highlight-v0.25.0-1a1816" alt="v0.25.0 highlights" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Platform" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="License" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Watch 90s full film (01:30 · with sound)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">Direct MP4</a> ·
  <a href="https://nomiaqm.com/?film=1#film">中文版宣传片</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film">
    <img src="docs/assets/nomi-overview-en.gif" alt="Nomi v0.25.0 animated overview: model pricing comparison, per-shot cost preview beside Send, canvas workflow, and timeline" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 at a glance</b> — Click to watch the <a href="https://nomiaqm.com/en/?film=1#film">90s full film with sound</a> or stream the <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">direct MP4</a>.</sub>
</p>

## At a glance

- **What it is:** a pro-grade desktop AI video canvas. Split a story into shots, stage 3D camera moves, generate keyframes and video per shot, arrange clips on a multi-track timeline, and export MP4.
- **Price:** Nomi itself is free — no Nomi account and no subscription fee. Connect your own API key (BYOK) or pay-as-you-go account (such as built-in APIMart), preview an estimated cost *before* spending, and pay only the model channel you choose. Every spend needs your OK, and what you approve is exactly what gets sent.
- **120+ models & custom routing:** 125 built-in models including Seedance 2.5, Kling 3.0 / 4.0, Veo 3.1, Wan 3.0, MiniMax H3 / H3 Max, MAGI-2, HappyWan, Nano Banana 3 & 2, GPT Image 2.6, Seedream 5.0 / 5.5, and Suno V6 — via built-in APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub, any OpenAI-compatible relay, and local or cloud ComfyUI workflow import.
- **Agents & MCP:** built-in canvas Agent orchestration plus a local MCP server so Claude Code, Codex, Cursor, Claude Desktop, and WorkBuddy can script shots, inspect projects, and drive workflows safely with per-batch approval.
- **Local-first & transparent diagnostics:** No Nomi account required; projects, prompts, and encrypted API keys stay local on disk. Basic anonymous crash and health diagnostics are announced in the app before anything is sent (depending on your region they start on or opt-in) and can be turned off any time in **Settings → General → Privacy & diagnostics**. API keys, your files, images, and videos are never collected.
- **Platforms & license:** macOS (Apple Silicon and Intel) and Windows; `AGPL-3.0-only` since 2026-08-01 (releases up to v0.18.1 keep `Apache-2.0`).
- **Name:** this Nomi is an AI video app. It is unrelated to the Nomi AI companion chatbot at nomi.ai.
- **Explore nomiaqm.com:** [Features](https://nomiaqm.com/en/features) · [Models](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Pricing](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Quick start](https://nomiaqm.com/en/quickstart) · [Docs](https://nomiaqm.com/en/docs) · [Release Notes](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Download

Latest builds are published on [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) — see the [v0.25.0 release notes](docs/release-notes/v0.25.0.md) for everything shipped in this milestone.

| System | Build | Download |
|---|---|---|
| macOS | Apple Silicon (`arm64`) | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel (`x64`) | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

Supported release targets are macOS arm64/x64 and Windows x64. Linux, Windows arm64, and macOS universal installers are not currently published.

<details>
<summary><b>First launch on macOS</b></summary>

The current macOS build is **not Apple Developer ID signed or notarized**, so macOS may block it on first launch. Only use the direct downloads above or links from the official Nomi website and GitHub repository.

1. Download the matching DMG, open it, and drag **Nomi** onto **Applications** in the window.
2. Open Nomi from Applications. If macOS says **“Nomi” Not Opened**, click **Done**, then open **System Settings → Privacy & Security**, scroll down to **Security**, click **Open Anyway** next to the Nomi message, and confirm. Since macOS 15, right-clicking the app and choosing **Open** no longer gets past this prompt; on macOS 14 and earlier it still works.

Only if macOS says Nomi is “damaged”, first confirm the installer came from an official Nomi link, then run:

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Do not disable Gatekeeper globally. To update, download the matching DMG, quit Nomi, then drag the new Nomi onto Applications and choose **Replace**.
</details>

<details>
<summary><b>First launch on Windows</b></summary>

The installer has no Authenticode signature. In the SmartScreen prompt, choose **More info** → **Run anyway**.
</details>

## Quick start

1. **Connect a model.** Pick built-in APIMart and paste one key, or add your own relay, OpenAI-compatible endpoint, or local or cloud ComfyUI. Rather not wire it yourself? Hand [Let your AI connect Nomi](docs/integrate-with-your-agent-en.md) to Claude Code or Codex.
2. **Say what you want to make.** Type it into the Agent panel, or start from a story in the storyboard table.
3. **Direct, arrange, and export.** Keep the takes you like, sequence them on the timeline, and export MP4.

> **Disclosure:** the APIMart link carries a referral code. You always pay providers directly with your own key. Nomi never proxies or resells inference, and every provider can be swapped for your own endpoint.

More: [Quick start](https://nomiaqm.com/en/quickstart) · [Features](https://nomiaqm.com/en/features) · [Models](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Pricing](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Connect your first model](docs/guide/model-connection-en.md) · [User guide](docs/user-guide.md) · [Providers](docs/provider-integration.md)

## Sponsors

Sponsors help keep Nomi free and open source. Sponsorship never buys default placement or a forced route: you connect only what you choose, with your own key, and pay them directly. [Want to appear here?](#community)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — access 400+ leading AI models (8,000+ versions, including Seedance, Kling, MiniMax, Nano Banana, Veo, and more) through one API, with high concurrency, pay-as-you-go elastic billing, end-to-end encryption, and free API testing. Nomi already includes RunningHub as an optional provider — paste your own Enterprise-Shared API key to use it. <b><a href="https://www.runninghub.ai/call-api?source=github">Test the API for Free →</a></b> (discounts &amp; free testing: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Thanks to RunningHub for sponsoring Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/metaso-logo-dark.png" /><img src="docs/media/sponsors/metaso-logo-light.png" alt="Metaso" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Video Generation API｜Metaso</a></b><br />【MiniMax H3】 Metaso uses 8,000 GPUs to generate video from ¥0.01/s (RMB). Prices start at ¥0.01/s for 768p and ¥0.016/s for 1080p. Generate 30-second videos in one pass with an OpenAI-compatible API or ComfyUI for less than the cost of self-hosting.<br />【HappyWan】 Get 42% off for a limited time!<br />🎁 Sign up via the <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi-exclusive link</a></b> to claim bonus credits and exclusive discounts.<br /><i>Nomi has no built-in preset for Metaso yet. Add it as an OpenAI-compatible endpoint or click <b>Let AI connect it for me</b> and Claude Code or Codex will set it up with your key. Thanks to Metaso for sponsoring Nomi!</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — an API platform focused on AI video and multi-image reference generation: Seedance 2.0 / 2.5, Wan 3, MiniMax and other mainstream models, OpenAI-compatible, pay-as-you-go. Nomi has no built-in preset for it yet; click <b>Let AI connect it for me</b> and Claude Code or Codex wires it in with your key. Thanks to Gway for sponsoring Nomi! <i>(The Gway links carry a referral code.)</i></td>
</tr>
</table>

## What you can do

### 1. Infinite Storyboard & Generation Canvas

<img src="docs/assets/readme/en/storyboard.webp" alt="The storyboard table: one row per shot with prompt, model, duration and a reference strip on top" width="100%" />

- **Structured storyboard table:** one row per shot with prompt, model, duration, aspect ratio, and a top consistency strip ("Keep consistent across shots") for locking character, scene, and prop reference cards across every shot.

<img src="docs/assets/readme/en/canvas.webp" alt="The generation canvas with six shot nodes" width="100%" />

- **Frame grouping & multi-reference linking:** wire, branch, and group shot nodes freely on the infinite canvas, mention project assets inline with `@`, and keep every generated take in a node's version history.

<img src="docs/assets/readme/en/list.webp" alt="The list view: the same shots as cards, with Generate all" width="100%" />

- **Canvas and list views stay in sync:** toggle between spatial wiring on the canvas and a card overview with one click beside **Generate**.

<img src="docs/assets/readme/en/price.webp" alt="The estimate chip and tooltip next to the send button" width="100%" />

- **Cost preview *before* spending & Sample Mode:** the send button displays a pre-run estimate for supported APIMart models (toggle credits, CNY, or USD; every spend needs your OK, and what you approve is exactly what gets sent), and **Sample Mode** (such as `Seedance 2.5` Sample mode) lets you test a low-cost 480p draft before upgrading to 1080p HD in one click.

<img src="docs/assets/readme/en/agent.webp" alt="The agent permission menu: Ask first and Auto-run" width="100%" />

- **Explicit spending permissions:** choose how the built-in Agent spends money:
  - **Ask first** (default). Undoable edits like rewriting text or placing nodes happen directly. Anything that generates, or cannot be undone, waits for your confirmation first.
  - **Auto-run**. Generation starts right away, with no confirmation each time. If one shot keeps failing, or a generation falls outside the plan, it stops and asks you. You can press Stop at any time. Generating from a storyboard plan in your document still asks once per batch. In this mode, irreversible actions are still confirmed every time.

### 2. 120+ Video, Image & Audio Models via BYOK / Pay-As-You-Go

<img src="docs/assets/readme/en/comfyui.webp" alt="Settings: local or cloud ComfyUI with Import custom workflow" width="100%" />

- **125 built-in models across video, image & audio:** including **Seedance 2.5**, **Kling 3.0 / 4.0**, **Veo 3.1**, **Wan 3.0**, **MiniMax H3 / H3 Max**, **MAGI-2**, **HappyWan**, **Nano Banana 3 & 2**, **GPT Image 2.6**, **Seedream 5.0 / 5.5**, and **Suno V6**.
- **Any channel or custom endpoint:** built-in APIMart, Kie.ai, Volcano Engine, ModelScope, and RunningHub, plus any OpenAI-compatible relay — click **Let AI connect it for me** and Claude Code or Codex looks up the endpoint and parameter contract while you paste your key inside Nomi's own window.
- **Local or cloud ComfyUI workflow import:** paste a standard `workflow.json` or exported `workflow_api.json` with zero key; Nomi reconciles nodes and checkpoints against that host's `/object_info` before running.
- Explore the full [Models catalog](https://nomiaqm.com/en/models), [Transparent pricing](https://nomiaqm.com/en/pricing), and [Prompts library](https://nomiaqm.com/en/prompts).

### 3. 3D-BOX Director & Layer Split

- **3D-BOX Director (`director` node):** stage characters, props, lights, and cameras inside a 3D viewport with keyframe/waypoint camera motion paths, measured shot sizes and moves, and 3D-BOX previz outputs attached directly as staging or motion references (`create_staging_reference` / `create_camera_move`).
- **Layer Split:** decompose a finished image (`Seedream 5.5` layer split) into a base layer and separate transparent layers, then move, corner-scale, delete, or paint individual layers on the built-in whiteboard.

### 4. Real Multi-Track Timeline & MP4 Export

- **Multi-track editing:** push approved frames, video clips, audio, and captions to the timeline in one click (`image`, `video`, `audio`, and caption tracks).
- **Audio waveform & auto-aspect:** scrub with ±10s skips, click subtitle lines to seek on the peak waveform, let the first added vertical or square clip auto-match `9:16` / `1:1` framing, and export local MP4 straight into your project's `exports/` directory.

### 5. MCP & Agent Orchestration

- **Built-in Agent + slash chips:** type `/` in the Agent input to attach skills and prompt presets, and get honest `Not checked` shot verification notices whenever frame checks cannot run instead of silent false passes.
- **External MCP server:** let **Claude Code**, **Codex**, **Cursor**, **Claude Desktop**, or **WorkBuddy** create projects, edit scripts/storyboards/canvases, inspect media, and run workflows while budget approval, per-shot spend confirmation, and final export remain gated inside Nomi.

## Nomi vs. Cloud Subscription Platforms

*Structural comparison snapshot as of `2026-12-10`.*

| Dimension | Nomi (Local Desktop) | Cloud Subscription AI Video Platforms |
|---|---|---|
| **Pricing Model** | Free desktop app (`$0` subscription) + BYOK or direct channel pay-as-you-go; pre-run cost preview before sending | Monthly platform subscription and/or platform credit markup |
| **Project Storage** | Plain local folder on your disk (scripts, storyboard, canvas, media, exports) | Cloud account & platform workspace lock-in |
| **Model & Pipeline Choice** | 125+ built-in models + OpenAI-compatible relays + local/cloud ComfyUI workflow import | Platform-selected models only |
| **External Agent Control (MCP)** | Native MCP server for Claude Code, Codex, Cursor, Claude Desktop & WorkBuddy | Closed web UI |
| **Timeline & MP4 Export** | Built-in multi-track timeline (video, image, audio waveform, captions) & local MP4 export | Varies by plan (duration caps, watermarks, or resolution gates) |
| **Source & License** | Open source (`AGPL-3.0-only`) | Proprietary closed-source SaaS |

*Cloud inference called through your API key still bills through the provider you configure; Nomi itself charges no subscription or per-generation fee.*

## MCP and Developer Quickstart

Connect external AI coding assistants in one click inside Nomi: **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** (supports **Claude Code**, **Codex**, **Cursor**, **Claude Desktop**, and **WorkBuddy**, automatically backing up existing configs to `.nomi-backup` and preserving other MCP servers).

```bash
# 1. Connect in Nomi Settings → Automation & permissions → External AI assistants (MCP protocol),
#    restart Claude Code, then verify the live MCP handshake:
claude mcp list

# 2. Optional bare-Node CLI from a source checkout (read + generate):
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

For other MCP hosts (such as Cline or Windsurf), open **Generic MCP client setup** on the same screen to copy your machine's exact configuration shape:

```json
{
  "mcpServers": {
    "nomi": {
      "command": "<Nomi Helper path>",
      "args": ["<mcpNodeLauncher.js path>"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NOMI_MCP_STDIO": "1"
      }
    }
  }
}
```

> **Always copy from Nomi rather than typing this snippet manually:** Nomi generates machine-signed `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF` entries per supported host so trusted assistants can run safely without exposing your API keys.

See [Quick start](https://nomiaqm.com/en/quickstart) · [Skills](https://nomiaqm.com/en/skills) · [Docs](https://nomiaqm.com/en/docs) · [Connect MCP clients](https://nomiaqm.com/en/docs/mcp/connect-clients) · [Models](https://nomiaqm.com/en/models) · [CLI + MCP guide](docs/guide/capability-core-cli-mcp.md) · [Let your AI connect Nomi](docs/integrate-with-your-agent-en.md).

## Prices on APIMart

Amounts below are estimates, read from [APIMart's pricing page](https://apimart.ai/pricing) on 2026-12-07 together with the "official price" that page lists next to them. Rates change; your own account and the in-app estimate decide. See the full [Transparent Pricing](https://nomiaqm.com/en/pricing) sheet for more flagship models and sources.

| Model · spec | APIMart price | Official price (as listed on APIMart's pricing page) |
|---|---|---|
| Kling 3.0 · 720p, silent | $0.0672 / second | $0.084 / second |
| Kling 3.0 · 1080p, silent | $0.0896 / second | $0.112 / second |
| Nano Banana Pro · 1K / 2K | $0.1072 / image | $0.134 / image |
| Nano Banana Pro · 4K | $0.192 / image | $0.24 / image |
| GPT Image 2 (official channel) · image output | $24 / million tokens | $30 / million tokens |

## Community

- Questions, workflows, what's next: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs and feature requests: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Release notes and short demos: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Scan to join the WeChat user group (when the group code expires, the image shows the maintainer instead — add **TZ857886159** and they will pull you into the group).

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="Nomi user group WeChat QR" width="200" />
</p>

Hit a bug? The code is open — send the error and the [issue-fix prompt](docs/guide/codex-issue-fix-prompt-en.md) to Claude Code or Codex, and it can often patch it for you. Anything everyone runs into, tell us and it goes into the mainline.

## For Teams

**Custom builds**, **Integrations**, **AGPL-compliant deployment**, and **Ongoing iteration** for teams that want Nomi inside a real production workflow. [Discuss a project](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — the form is public, so share only a non-confidential summary and never post credentials, private contact details, budget details, or NDA-protected information.

## Developers

Requires Node.js 24.15+ and pnpm.

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

```text
electron/    Electron main process, local runtime, storage, and model calls
src/         React + Vite + Tailwind workbench
skills/      Skill Pack v2; see docs/skill-pack-format.md
```

Useful checks: `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

Research tooling (searching what creators say on Douyin / Xiaohongshu / Bilibili / X) reads its key only from the `TIKHUB_API_KEY` environment variable — see [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md).

## Contributing

Bug reports, feature proposals, documentation, and code contributions are welcome. Contributors do not need to sign a CLA; contributions are accepted under AGPL-3.0-only.

- [Report a bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Ask a question or share an idea](https://github.com/aqm857886159/Nomi/discussions)

## License

See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled FFmpeg and ffprobe licenses and corresponding source.

Current releases are licensed under AGPL-3.0-only; historical releases published under Apache-2.0 keep their original license.

See [LICENSE](LICENSE). Paid services can include AGPL-compliant custom development, integration, deployment, training, and ongoing iteration. Nomi does not offer a closed-source distribution that withholds the corresponding source code.
