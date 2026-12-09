<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: Pro-grade AI video canvas. No subscription. The Nomi canvas with six generated shots." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Pro-grade AI video canvas. No subscription.</h1>

<p align="center">
  Connect your own relay, API key or local ComfyUI. Script to final cut in one place; you pay only the model channel you choose.<br />
  Open source (AGPL-3.0), local-first, for macOS and Windows.
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="https://nomiaqm.com/en/">Website</a> ·
  <a href="https://nomiaqm.com/en/features">Features</a> ·
  <a href="https://nomiaqm.com/en/models">Models</a> ·
  <a href="https://nomiaqm.com/en/pricing">Pricing</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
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
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Platform" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="License" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Watch 90s full film (01:30 · with sound)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">Direct MP4</a> ·
  <a href="https://nomiaqm.com/?film=1#film">中文版宣传片</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## At a glance

- **What it is:** a pro-grade desktop AI video canvas. Split a story into shots, generate keyframes and video per shot, arrange them on a real timeline, and export MP4.
- **Price:** Nomi itself is free: no Nomi account and no subscription fee. Connect your own API key (BYOK) or pay-as-you-go account (such as built-in APIMart), preview an estimated cost before clicking Generate, and pay only the model channel you choose.
- **Connect:** built-in APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub, any OpenAI-compatible endpoint or relay, and one-click local or cloud ComfyUI workflow import.
- **Agents:** built-in Agent orchestration in the canvas plus an MCP server that lets Claude Code, Codex, or Cursor drive Nomi.
- **Local-first:** a project is a plain folder on your disk; keys are stored encrypted on your machine.
- **Platforms:** macOS (Apple Silicon and Intel) and Windows.
- **License:** AGPL-3.0-only since 2026-08-01. Releases up to v0.18.1 were published under Apache-2.0 and keep that license.
- **Name:** this Nomi is an AI video app. It is unrelated to the Nomi AI companion chatbot at nomi.ai.
- **Explore nomiaqm.com:** [Features](https://nomiaqm.com/en/features) · [Models](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Pricing](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Quick start](https://nomiaqm.com/en/quickstart) · [Docs](https://nomiaqm.com/en/docs) · [Release Notes](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Download

| System | Build | Download |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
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

1. **Connect a model.** Pick the built-in APIMart and paste one key, or add your own relay, OpenAI-compatible endpoint, or local or cloud ComfyUI. Rather not do it yourself? Hand [Let your AI connect Nomi](docs/integrate-with-your-agent-en.md) to Claude Code or Codex.
2. **Say what you want to make.** Type it into the agent panel, or start from a story in the storyboard.
3. **Direct and export.** Keep the takes you like, arrange the timeline, export MP4.

> **Disclosure:** the APIMart link carries a referral code. You always pay providers directly with your own key. Nomi never proxies or resells inference, and every provider can be swapped for your own endpoint.

More: [quick start](https://nomiaqm.com/en/quickstart) · [features](https://nomiaqm.com/en/features) · [models](https://nomiaqm.com/en/models) · [prompts](https://nomiaqm.com/en/prompts) · [skills](https://nomiaqm.com/en/skills) · [pricing](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [connect your first model (English)](docs/guide/model-connection-en.md) · [user guide](docs/user-guide.md) · [providers](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## Sponsors

Sponsors help keep Nomi free and open source. Sponsorship never buys default placement or a forced route: you connect only what you choose, with your own key, and pay them directly. [Want to appear here?](#community)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — access 400+ leading AI models (8,000+ versions, including Seedance, Kling, MiniMax, Nano Banana, Veo, and more) through one API, with high concurrency, pay-as-you-go elastic billing, end-to-end encryption, and free API testing. Nomi already includes RunningHub as an optional provider — paste your own Enterprise-Shared API key to use it. <b><a href="https://www.runninghub.ai/call-api?source=github">Test the API for Free →</a></b> (discounts &amp; free testing: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Thanks to RunningHub for sponsoring Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — an API platform focused on AI video and multi-image reference generation: Seedance 2.0 / 2.5, Wan 3, MiniMax and other mainstream models, OpenAI-compatible, pay-as-you-go. Nomi has no built-in preset for it yet; click <b>Let AI connect it for me</b> and Claude Code or Codex wires it in with your key. Thanks to Gway for sponsoring Nomi! <i>(The Gway links carry a referral code.)</i></td>
</tr>
</table>

## What you can do

### Split the story into shots, one row per shot

<img src="docs/assets/readme/en/storyboard.webp" alt="The storyboard table: one row per shot with prompt, model, duration and a reference strip on top" width="100%" />

The storyboard table puts each shot on one row: description, model, duration and aspect, then generate them in a batch. The strip on top, "Keep consistent across shots", holds character, scene and prop reference cards; lock one and every shot that uses it refers to it.

### Canvas and list: one set of shots, two ways to look

<img src="docs/assets/readme/en/canvas.webp" alt="The generation canvas with six shot nodes" width="100%" />

Wire, branch and group nodes freely on the canvas. A node keeps every earlier version when you regenerate it, so you can flip back and swap the main one.

<img src="docs/assets/readme/en/list.webp" alt="The list view: the same shots as cards, with Generate all" width="100%" />

The icon beside "Generate" in the top bar switches to a list: the same shots as an overview, open one for the large image and generate right there.

### Ask the agent, and decide when money is spent

<img src="docs/assets/readme/en/agent.webp" alt="The agent permission menu: Ask first and Auto-run" width="100%" />

The agent reads your script and canvas, splits shots, arranges generations and the timeline. Two modes:

- **Ask first** (default). Undoable edits like rewriting text or placing nodes happen directly. Anything that generates, or cannot be undone, waits for your confirmation first.
- **Auto-run**. Generation starts right away, with no confirmation each time. If one shot keeps failing, or a generation falls outside the plan, it stops and asks you. You can press Stop at any time. Generating from a storyboard plan in your document still asks once per batch. In this mode, irreversible actions are still confirmed every time.

When the agent is unsure it asks you, or shows a plan to confirm before it acts.

### See the estimate before you generate

<img src="docs/assets/readme/en/price.webp" alt="The estimate chip and tooltip next to the send button" width="100%" />

The send button shows an estimated cost for the shot you are about to generate (with a unit toggle for credits, CNY, or USD where available). Amounts are estimates, calculated at the APIMart public rate; they are recorded at the actual APIMart charge once the job is done.

### Connect what you already use

<img src="docs/assets/readme/en/comfyui.webp" alt="Settings: local or cloud ComfyUI with Import custom workflow" width="100%" />

- **APIMart**, built in: one key for mainstream video, image and audio models.
- **Any OpenAI-compatible endpoint or relay.** New model today? Click **Let AI connect it for me** and Claude Code or Codex looks up the endpoint, parameters and model IDs; you paste the key on Nomi's own page (the assistant never sees it); one real test runs, and the model is listed once it works.
- **ComfyUI**, local, LAN or cloud, no key. Paste a `workflow.json` (or an exported `workflow_api.json`); Nomi checks it against that machine's `/object_info` and reports missing nodes or models on the spot. Workflows that need custom nodes you have not installed will not run.

### And more

- **Sample mode:** render a lower-cost 480p sample first (such as Seedance 2.5 Sample mode), and upgrade to 1080p HD in one click once you like the motion and framing.
- **Layer split:** split a generated image into a base image and transparent layers to move, scale, delete, or paint on the whiteboard.
- **@ a reference & `/` presets:** mention an asset with `@` in a prompt (or type `/` in the Agent input for skills and prompt presets) so the generation refers to it directly.
- **Timeline:** send generated images, clips, audio, and captions to the timeline in one click, edit, and export MP4.
- **Bring your own agent:** an MCP server lets Claude Code, Codex or Cursor drive Nomi, reusing the credits that come with your agent subscription. See [Let your AI connect Nomi](docs/integrate-with-your-agent-en.md).
- **Yours:** a project is a plain folder on your disk: canvas, storyboard, timeline, every generated file, and the exported film. No account. Data feedback is announced in the app before anything is sent. Depending on your region it starts on or off, and you can turn it off any time in Settings → Privacy & diagnostics. API keys, your files, images and videos are never collected.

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

WeChat users can scan to join the user group (left). If the group code has expired, add the maintainer (right) at **TZ857886159**.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg" alt="Nomi user group WeChat QR" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="Nomi maintainer WeChat QR" width="180" /></a>
</p>

Hit a bug? The code is open — send the error and the [issue-fix prompt](docs/guide/codex-issue-fix-prompt-en.md) to Claude Code or Codex, and it can often patch it for you. Anything everyone runs into, tell us and it goes into the mainline.

## For Teams

**Custom builds**, **Integrations**, **AGPL-compliant deployment**, and **Ongoing iteration** for teams that want Nomi inside a real production workflow. [Discuss a project](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — the form is public, so share only a non-confidential summary and never post credentials, private contact details, budget details, or NDA-protected information.

## Developers

Requires Node.js 22+ and pnpm.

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

Current releases are licensed under AGPL-3.0-only; historical releases published under Apache-2.0 keep their original license.

See [LICENSE](LICENSE). Paid services can include AGPL-compliant custom development, integration, deployment, training, and ongoing iteration. Nomi does not offer a closed-source distribution that withholds the corresponding source code.
