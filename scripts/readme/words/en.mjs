export default {
  file: 'README.md',
  language: 'English',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'One&nbsp;product&nbsp;photo, one&nbsp;finished&nbsp;ad',
  lede: 'Make the shots on a canvas and cut them on a timeline, in&nbsp;one&nbsp;app.<br>No subscription. Pay&nbsp;only&nbsp;for&nbsp;the&nbsp;models&nbsp;you&nbsp;use.<br>Free and open source. Your films are saved on&nbsp;your&nbsp;own&nbsp;computer.',
  download: { mac: 'Download for Mac', windows: 'Download for Windows' },
  links: { film: 'Watch&nbsp;the&nbsp;Nomi&nbsp;film', intel: 'Intel&nbsp;Mac', guide: 'Install&nbsp;guide' },
  coverAlt: 'Client wants a change? Redo just that shot. A perfume ad above its timeline: in shot 3 the same bottle moves from a glacier to a volcano.',
  films: { tempo: 'Watch', apex: 'Sports car', roast: 'Coffee', ember: 'Perfume' },
  adAlt: 'One product photo of a hand cream, three shots made from it, and the finished vertical ad with its captions.',
  adPrice: ({ roughUsd, tier }) => `Generating the product photo and all three shots cost about&nbsp;${roughUsd}&nbsp;at&nbsp;${tier}.`,
  nav: { made: 'How&nbsp;they&nbsp;were&nbsp;made', can: 'What&nbsp;else', cost: 'Cost', download: 'Download', questions: 'Questions', sponsors: 'Sponsors', community: 'Community' },
  headings: {
    made: 'How these films were made', can: 'What else you can do', cost: 'What it costs', download: 'Download and install', guide: 'Install guide', after: 'Once it is installed',
    questions: 'Common questions', sponsors: 'Sponsors', community: 'Community', teams: 'For Teams', developers: 'Developers', license: 'Contributing and license',
  },
  made: {
    note: ({ roughUsd }) => `**The hand cream ad** (the one under the download buttons) was really made in Nomi. It took five messages; the product photo and all three shots are AI-generated, and that first pass of pictures cost about ${roughUsd} ([the sums are below](#what-it-costs)). We have changed two things since: the last shot was remade from the same product photo and trimmed at the edges, and the music was swapped for a track that is free for commercial use. The project comes with the app, so you can open it and see for yourself.

**The watch, sports car, coffee and perfume films** are 90-second demos, made to show how the app works. Their projects, assets, some assistant replies and the cost figures were prepared in advance. The ads inside them combine 3D rendering, compositing and AI generation and were not made start to finish in Nomi, so don't go by the hand cream price.

The interface is real throughout, and waiting time is cut. Actual features and prices depend on your version and the models&nbsp;you&nbsp;use.`,
    said: 'These are the first two of the five messages behind the hand cream ad:',
    opening: ({ opening }) => opening.en,
    canvas: '**On the canvas,** the product photo feeds all three shots, so it is the same tube wherever it shows up.',
    canvasAlt: 'The Nomi canvas: a product photo of a hand cream tube wired to three shots, dry hands, the cream being squeezed out, and the tube on a window sill.',
    edit: ({ filmSeconds }) => `**On the timeline,** the three shots, the captions and the music are cut to ${filmSeconds} seconds and ready to export.`,
    editAlt: 'The Nomi editor: the finished vertical ad in the preview, and captions, shots and music on the timeline below it.',
    yours: (site) => `Once Nomi is installed, this project is the first thing you see. Changing a caption or putting in your own photos costs nothing. Not happy with a shot? [Redo just that one](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['You want to', 'In Nomi'],
    rows: (site) => [
      ['Keep products and people the same in every shot', `Give each one a reference picture. Every shot it appears in uses it automatically. [How it works](${site}/docs/guides/consistent-product-character)`],
      ['Try a shot cheaply first', 'Some video models have a sample mode: check the motion and framing at 480p, then make the full-quality version in one click.'],
      ['Decide where the camera goes', 'Place people, props, lights and a camera in a 3D scene, then give the model that frame or that camera move as a reference. In the app it is called 3D-BOX.'],
      ['Change one part of a picture', 'Split the picture into layers and move, resize, delete or paint on just one. The result is saved as a new version.'],
      ['Leave the legwork to the assistant', 'It reads your script, breaks it into shots, makes the pictures and lays out the timeline. By default it asks before anything that costs money.'],
      ['Finish the film in the same place', 'Video, pictures, music and captions each get their own track. Vertical, square or wide, exported as MP4.'],
      ['Use the models you already have', 'APIMart, Kie.ai, Volcano Engine, ModelScope and RunningHub are built in. ComfyUI works too, on your own machine or in the cloud, and so do [most other providers](#common-questions).'],
    ],
    models: (site) => `Built in: video, picture and audio models, including Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream and Suno. [See every model](${site}/models)`,
    more: (site) => `[All features](${site}/features) · [Prompts](${site}/prompts) · [Skills](${site}/skills) · [Guides](${site}/docs)`,
  },
  cost: {
    free: 'Nomi is free: no account to create, no subscription. The only thing you pay for is the AI models. You open an account on a model provider\'s site and pay them directly. They give you a key, a string of letters and numbers that you paste into Nomi so it can use your account. [How to get one](#once-it-is-installed)',
    example: 'Here is what the pictures in the hand cream ad cost, made once from start to finish:',
    head: ['What', 'How it adds up', 'Cost'],
    photo: ['Product photo', '1 picture'],
    shots: ({ shots, seconds, tier, rate }) => [`Three shots, Seedance 2.0 mini, ${tier}`, `${shots} shots × ${seconds} seconds ×&nbsp;${rate}`],
    total: 'Total',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Retakes are extra, and so is chatting with the assistant: those five messages, on ${chatModel}, came to about ${chat} at list price.`,
    after: ({ higherTier, higherUsd, asOf }) => `At ${higherTier}, the same pictures would cost about ${higherUsd}. The video rate is APIMart's public price on ${asOf('en-US')}; the photo is what we were actually charged. Prices change, so go by the estimate in&nbsp;the&nbsp;app.`,
    consent: 'With the built-in APIMart, an estimate sits next to the send button. By default nothing is spent until you say yes, and what you approve is exactly what&nbsp;gets&nbsp;sent.',
    disclosure: `**Disclosure:** you always use your own key and pay the provider directly. Nomi does not sit in between or resell anything, and you can swap any provider for your own. The APIMart link on this page carries a referral code.`,
    more: (site) => `[Price list](${site}/pricing) · [Cost calculator](${site}/tools/ai-video-cost-calculator)`,
  },
  install: {
    latest: (site) => `Click a file name to download the latest version. What changed in each one is in the [changelog](${site}/changelog).`,
    head: ['System', 'Build', 'Download'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Linux, Windows arm64, and macOS universal installers are not currently published.',
    unsigned: 'The installers are not signed yet, so your system will stop Nomi the first time you open it. Open the steps for your system below to let it through.',
    mac: { title: `First launch on macOS`, before: `The current macOS build is **not Apple Developer ID signed or notarized**, so macOS may block it on first launch. Only use the direct downloads above or links from the official Nomi website and GitHub repository.

1. Download the matching DMG, open it, and drag **Nomi** onto **Applications** in the window.
2. Open Nomi from Applications. If macOS says **“Nomi” Not Opened**, click **Done**, then open **System Settings → Privacy & Security**, scroll down to **Security**, click **Open Anyway** next to the Nomi message, and confirm. Since macOS 15, right-clicking the app and choosing **Open** no longer gets past this prompt; on macOS 14 and earlier it still works.

Only if macOS says Nomi is “damaged”, first confirm the installer came from an official Nomi link, then run:`, after: `Do not disable Gatekeeper globally. To update, download the matching DMG, quit Nomi, then drag the new Nomi onto Applications and choose **Replace**.` },
    windows: { title: `First launch on Windows`, body: `The installer has no Authenticode signature. In the SmartScreen prompt, choose **More info** → **Run anyway**.` },
    slow: '**Slow download?** The buttons and the table above download from nomiaqm.com. If a download stops halfway, resume it from your browser\'s download list instead of starting over. If it still will not finish, tell us in [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions).',
    after: ({ signup }) => [
      '**Open the hand cream film** that comes with it, change a caption and play it. No account, nothing to pay.',
      [
        '**Connect a model so you can make new shots.** Click **Connect** in Nomi. The built-in APIMart is enough on its own: one account covers pictures, video and music. It takes three steps:',
        `**Sign up.** Open an account at [APIMart](${signup}), or log in if you already have one.`,
        '**Top up.** Its site lists Visa, Mastercard, Alipay and PayPal; which ones you see depends on where you are. There is no monthly fee, you are charged as you use it, and you can ask for unused money back within 7 days of topping up.',
        '**Get your key.** Create one on APIMart\'s **API Keys** page and copy it; it starts with `sk-`. Back in Nomi, on the **Connect APIMart** page, paste it into the box labelled **After step 3, paste your key here**. It stays on your computer.',
      ],
      '**Tell Nomi what you want to make.** Type it to the assistant, or start from a story in the storyboard table. Keep the takes you like, put them in order and export the MP4.',
    ],
    more: (site) => `[Quick start](${site}/quickstart) · [Guides](${site}/docs)`,
  },
  questions: [
    ['Can I use a model provider that is not built in?', 'Most likely. Anything with an OpenAI-compatible API connects directly, and so does ComfyUI. For the rest, click **Let AI connect it for me**: Claude Code or Codex reads the provider\'s docs, and you paste the key into Nomi yourself, where they cannot see it. [Step by step](docs/guide/model-connection-en.md). Still stuck? Post the error in [Issues](https://github.com/aqm857886159/Nomi/issues), without your key.'],
    ['Where are my files?', `Project folders, prompts and encrypted API keys stay on your own disk. Basic anonymous crash and health diagnostics are announced in the app before anything is sent (depending on your region they start on or opt-in) and can be turned off any time in **Settings → General → Privacy & diagnostics**. API keys, your files, images, and videos are never collected.`],
    ['How is it different from a monthly web tool?', 'The app is free and open source, your projects are ordinary folders on your disk, and you choose the models and pay for what you use instead of paying by the month.'],
    ['Is this nomi.ai?', 'No. That is an AI companion chatbot; this Nomi is an AI video app.'],
  ],
  sponsors: {
    lede: `Sponsors help keep Nomi free and open source. Sponsoring does not make anyone the default in Nomi: you choose who to connect, use your own key and pay them directly. The prices below are the sponsors' own. [Want&nbsp;to&nbsp;appear&nbsp;here?](#community)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — access 400+ leading AI models (8,000+ versions, including Seedance, Kling, MiniMax, Nano Banana, Veo, and more) through one API, with high concurrency, pay-as-you-go elastic billing, end-to-end encryption, and free API testing. Nomi already includes RunningHub as an optional provider — paste your own Enterprise-Shared API key to use it. <b><a href="https://www.runninghub.ai/call-api?source=github">Test the API for Free →</a></b> (discounts &amp; free testing: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Thanks to RunningHub for sponsoring Nomi!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Video Generation API｜Metaso</a></b><br />【MiniMax H3】 Metaso uses 8,000 GPUs to generate video from ¥0.01/s (RMB). Prices start at ¥0.01/s for 768p and ¥0.016/s for 1080p. Generate 30-second videos in one pass with an OpenAI-compatible API or ComfyUI for less than the cost of self-hosting.<br />【HappyWan】 Get 42% off for a limited time!<br />🎁 Sign up via the <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi-exclusive link</a></b> to claim bonus credits and exclusive discounts.<br /><i>Nomi has no built-in preset for Metaso yet. Add it as an OpenAI-compatible endpoint or click <b>Let AI connect it for me</b> and Claude Code or Codex will set it up with your key. Thanks to Metaso for sponsoring Nomi!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — an API platform focused on AI video and multi-image reference generation: Seedance 2.0 / 2.5, Wan 3, MiniMax and other mainstream models, OpenAI-compatible, pay-as-you-go. Nomi has no built-in preset for it yet; click <b>Let AI connect it for me</b> and Claude Code or Codex wires it in with your key. Thanks to Gway for sponsoring Nomi! <i>(The Gway links carry a referral code.)</i>`],
    ],
  },
  community: {
    before: `- Questions, workflows, what's next: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs and feature requests: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Release notes and short demos: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

We also have a user group on WeChat. Scan the code to join; if it has expired, add **TZ857886159** on WeChat and we will&nbsp;invite&nbsp;you.`,
    qrAlt: `Nomi user group WeChat QR`,
    after: `If you use Claude Code or Codex, give it the error together with [this prompt](docs/guide/codex-issue-fix-prompt-en.md) and it can often fix the problem for you. If others are likely to hit it too, tell us and we will fix it in Nomi itself.`,
  },
  teams: `For teams that want Nomi in their real production work: custom features, connecting it to your systems, deployment and ongoing support, all under the AGPL. [Tell us about your project](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). The form is public, so keep it to a short summary: no passwords or keys, private contact details, budgets or anything under NDA.`,
  developers: {
    needs: 'Requires Node.js 24.15+ and pnpm. No Docker or database.',
    checks: 'Useful checks: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `AI assistants such as Claude Code and Codex can work in Nomi over MCP: create projects, and edit scripts, storyboards and the canvas. Spending money and exporting still wait for your go-ahead in Nomi. Open **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** and connect Claude Code, Codex, Cursor, Claude Desktop or WorkBuddy in one click. Copy the setup from there rather than typing it out: it includes a signature that only works on your computer. Or give your assistant [this guide](docs/integrate-with-your-agent-en.md) and let it connect itself. [Connect MCP clients](${site}/docs/mcp/connect-clients)`,
  },
  license: `Bug reports, feature proposals, documentation, and code contributions are welcome. Contributors do not need to sign a CLA; contributions are accepted under AGPL-3.0-only.

- [Report a bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Ask a question or share an idea](https://github.com/aqm857886159/Nomi/discussions)

See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled FFmpeg and ffprobe licenses and corresponding source.

Licensed under AGPL-3.0-only since 2026-08-01; releases up to v0.18.1 keep Apache-2.0.

See [LICENSE](LICENSE). We do not offer a closed-source version of Nomi that withholds its source code.`,
}
