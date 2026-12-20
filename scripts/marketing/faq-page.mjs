// 问答页（/faq 与 /en/faq）：24 个面向真实搜索意图的创作者问答，全部落回已合入的功能与事实出处；
// 不支持的能力明确写「目前不支持」。按 Schema.org / Google FAQPage 结构输出 JSON-LD。
import { localizedRoutes } from './routes.mjs'
import { contentByLocale } from './content.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { PRICE_CHECKED, renderPriceTable } from './prices.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const zhCN = {
  path: '/faq',
  meta: {
    title: '常见问题 Q&A（24 题）：不订阅模式、ComfyUI 接入、价格与本地隐私｜Nomi',
    description: 'Nomi 24 个高频问题实答：AI 视频怎么不订阅、ComfyUI 与外部助手接入、Seedance 与可灵参考价怎么看、本地项目与云端区别及不支持边界。',
    imageAlt: 'Nomi 常见问题 Q&A',
  },
  eyebrow: '常见问题 · 24 题实答',
  titleLead: '把真实关心的问题，',
  titleEmphasis: '一次性写明白。',
  lede: '覆盖无订阅计费逻辑、ComfyUI 与多渠道接入、分镜画布与 Agent 权限，以及本地文件夹、隐私与当前能力边界。做不到的功能一律写「目前不支持」。',
  pricingBtn: '看完整价格透明页',
  quickstartBtn: '看快速上手',
  refTableTitle: '核对参考价速览（详细对比见价格透明页）',
  groups: [
    {
      id: 'billing',
      kicker: '01 / 计费与不订阅模式',
      title: '计费、参考价与花费控制',
      items: [
        { q: 'AI 视频怎么做到不收订阅费？Nomi 靠什么方式运作？', a: 'Nomi 是遵循 AGPL-3.0 协议的开源桌面软件，软件本身免费、不设 Nomi 账号也不卖点数套餐。你把自己在 APIMart、Kie.ai、火山方舟、魔搭社区或任意中转站的 API Key 填进去，由你和模型渠道直接结算；也可以接本地 ComfyUI。' },
        { q: 'Nomi 会在模型账单上额外抽成或加价吗？', a: '不抽成、不经手资金。点击生成前，画布输入框旁的胶囊按 APIMart 公开价做单次预估，最终扣费以你实际接入的上游服务商结算账单为准。' },
        { q: '可灵 3.0、Seedance 2.0、Veo 3.1 Fast、Suno V6 这些模型怎么看各自参考价？', a: `可灵 3.0、Nano Banana Pro、GPT Image 2 等已对照厂商官网公开价的行展示在上方参考价速览表与「价格透明」页；Seedance 2.0、Seedance 2.5、Veo 3.1 Fast 与 Suno V6 均在「价格透明」页单列 ${PRICE_CHECKED} 核对的 APIMart 公开参考价，并在画布发送键旁实时预估。` },
        { q: '点击生成前能知道这一镜大概花多少吗？', a: '可以。Nomi 在画布发送按钮旁提供悬浮计费胶囊，根据你当前选定的模型、清晰度和时长提前估出参考用量；生成完成后按服务商实际返回记账。' },
        { q: '有没有不花钱也能跑通测试的方法？', a: '有两条路：一是在设置接入魔搭社区等提供免费额度的渠道，二是把计算路由切到你自己的本地 ComfyUI；另外在做高清成片前也可以先用画布的样片模式低成本验证构图。' },
        { q: '为什么不同页面上不直接写死绝对低价？', a: `各模型渠道与官方定价随时间动态调整，Nomi 不经手交易也不保证任意渠道在任意时段一定最低；我们只展示标注了核对日期（${PRICE_CHECKED}）和公开出处的参考价对照表。` },
      ],
    },
    {
      id: 'providers',
      kicker: '02 / 模型接入与 ComfyUI',
      title: '外部模型、ComfyUI 与外部助手',
      items: [
        { q: '怎么把本地 ComfyUI 接到 Nomi 视频画布？', a: '打开「设置 → 模型 → 其他接入方式 → 本地 ComfyUI」，填入本机默认地址（127.0.0.1:8188）或云端平台提供的 ComfyUI 地址，直接粘贴 ComfyUI 保存的 workflow.json 或 Export (API) 导出的 workflow_api.json 即可解析节点接入。注意当前按标准工作流节点解析，并非兼容所有自定义插件工作流。' },
        { q: 'Nomi 目前内置支持接哪些云端平台与渠道？', a: '开箱可配置 APIMart、Kie.ai、火山方舟（Volcengine）、魔搭社区（ModelScope）、即梦会员桥接，以及任何 OpenAI 兼容接口地址和已有脚本。' },
        { q: '同一部片子里，不同镜头可以混用不同厂商的模型吗？', a: '可以。在分镜表里每一行都能单独挑选模型与渠道，画布节点也可以按镜头随时切可灵、Seedance、Veo、Nano Banana Pro 或 Suno V6。' },
        { q: '新出的热门模型如果还没出现在默认列表里怎么办？', a: '可以通过「自定义 API」或 ComfyUI 工作流立刻接入，也可以利用仓库内置的模型接入 Skill 让 Claude Code 或 Codex 在本地为你补全通道定义。' },
        { q: '怎么让 Claude Code、Codex 或 Cursor 直接驱动 Nomi？', a: '在软件内开启 MCP 服务并在教程页（/docs/mcp/connect-clients）复制客户端配置即可。外部助手通过 MCP 工具读画布、写分镜和发起任务，但看不到你本机保存的 API Key 原文。' },
        { q: '如果生成到一半断线或者超时了，会丢结果吗？', a: '遇到网络中断或超时时，Nomi 提供上游任务重查与重新取回卡片，允许重新拉取上游已经跑完的成片结果。具体扣费是否退还由上游服务商规则决定，Nomi 不承诺上游调用失败一律免扣。' },
      ],
    },
    {
      id: 'workflow',
      kicker: '03 / 分镜、画布与 Agent',
      title: '创作工作流与自动化边界',
      items: [
        { q: '从一句话写脚本到导出 MP4，Nomi 里的完整步骤是什么？', a: '先在左侧文稿区起草剧本或让 Nomi 拆分成结构化分镜表；在表头锁定角色、道具和场景定妆卡；再到生成画布（或列表视图）生成多版本画面与视频并挑选最佳版；最后一键送入多轨时间轴补齐配乐和字幕，导出 MP4 到项目 exports/ 文件夹。' },
        { q: '分镜表、空间画布、列表视图有什么区别？', a: '三者共用同一份底层项目数据：分镜表一镜一行，适合改提示词、切模型与调时长；画布适合多版本派生、截帧剪辑与看连线关系；列表视图适合镜头较多时按序号总览和批量发起。' },
        { q: '怎么让同一个角色在多个镜头里保持外观一致？', a: '开拍前在分镜表「跨镜头要一致的」区域生成并锁定角色、场景、道具定妆参考卡，并在后续提示词里用 @ 引用该素材。实际一致性受所选模型自身能力限制，Nomi 不做零漂移的绝对人脸一致性承诺。' },
        { q: '画布上的「样片模式」适合什么时候用？', a: '需要快速试镜头的景别、机位和大致运镜节奏时，先选支持样片模式的规格（例如 Seedance 2.5 样片模式）出低成本草稿；确认构图后再切到 720p、1080p 或 4K 出正片。' },
        { q: 'Agent 会不会在我没确认的情况下直接大量花钱？', a: '默认处于「请求批准」档：改文案、摆节点这些可撤销操作会直接完成；凡是要发起生成或不可撤销的动作，都会先停下来展示确认卡等你批准。只有你自己手动切到「直接生成」后才会连续执行。' },
        { q: '导出 MP4 前能加音乐和字幕吗？', a: '可以。在底部时间轴的预览模式中提供了图片轨、视频轨、配乐与文字字幕轨；也可以直接在工作台内用 Suno V6 生成纯音乐配乐拖入时间轴后一键导出 1080p MP4。' },
      ],
    },
    {
      id: 'privacy',
      kicker: '04 / 本地存储、开源与当前限制',
      title: '隐私安全、系统支持与做不到的事',
      items: [
        { q: '「本地优先」和完全云端工具到底有什么区别？项目文件存在哪？', a: 'Nomi 的项目就是你电脑硬盘上的一个普通文件夹，文稿、分镜、画布、每一张生成图和导出的 MP4（在 exports/ 目录）都在你本地；软件没有账号系统也不会把你的作品同步到 Nomi 云端。需要注意的是生成云端模型时仍需联网把本次请求发给你配置的模型平台，因此并非纯本地无网运行。' },
        { q: '我的 API Key 存在哪？会上传到 Nomi 服务器吗？', a: '所有 API Key 均在 Nomi 设置界面录入，通过操作系统底层钥匙串机制（Electron safeStorage）加密保存在你电脑的用户配置目录，不会上传到任何 Nomi 服务器，外部 MCP 助手也无法读取私钥原文。' },
        { q: '默认会收集匿名统计或操作日志吗？', a: '中国大陆默认开启基础匿名使用数据（仅功能成没成、失败原因类别、耗时与版本），并在首次使用后不打断操作地明确告知；Agent 对话内容需单独勾选才会附上（上传前在本机去掉 Key、邮箱、手机号和带用户名的路径，30 天后删除）。欧盟、英国、瑞士、韩国等需先征询的地区默认关闭并先询问。任何时候都可在「设置 › 通用 › 隐私与诊断」一键关闭并清除本机待发记录，绝不出售、不给第三方、不用于训练 AI 模型。' },
        { q: 'Nomi 目前支持精确对口型（唇形同步）吗？', a: '目前不支持精确对口型或唇形同步。如果你的成片中有强对口型需求，建议在外部专用工具处理完口型后再把视频片段导入 Nomi 时间轴统一编排。' },
        { q: 'Mac 首次打开提示「无法验证开发者」或报错怎么处理？', a: '当前 macOS 安装包尚未进行苹果官方公证签名，请按下载弹窗或快速上手页的步骤进入「系统设置 → 隐私与安全性」点击「仍要打开」（部分新版 macOS 已禁止右键直接打开），版本更新目前需手动下载新包。' },
        { q: '有网页在线剪辑版、iPad 版或手机 App 吗？', a: '目前不支持浏览器在线直接运行完整画布渲染，也没有 iOS / Android 手机端。Nomi 现阶段提供 macOS（Apple Silicon / Intel）与 Windows（64 位）桌面端安装包。' },
      ],
    },
  ],
}

const english = {
  path: '/en/faq',
  meta: {
    title: 'FAQ (24 Q&As): No Subscription, ComfyUI, Rates & Local Privacy | Nomi',
    description: '24 direct answers about Nomi: zero-subscription AI video canvas, ComfyUI & MCP setup, Seedance & Kling pricing estimates, local files, and current limits.',
    imageAlt: 'Nomi FAQ Q&A',
  },
  eyebrow: 'FAQ · 24 Verified Answers',
  titleLead: 'Straight answers to',
  titleEmphasis: 'what creators actually ask.',
  lede: 'Covers zero-subscription billing, ComfyUI and model connections, storyboard and agent permissions, plus local-first privacy and unsupported features.',
  pricingBtn: 'Open pricing sheet',
  quickstartBtn: 'Read quickstart',
  refTableTitle: 'Reference rate snapshot (see Pricing page for full breakdown)',
  groups: [
    {
      id: 'billing',
      kicker: '01 / Billing & No Subscription',
      title: 'Pricing logic, estimates & free routes',
      items: [
        { q: 'How does Nomi work without a monthly subscription?', a: 'Nomi is open-source desktop software under AGPL-3.0 with no Nomi account and no subscription fee. You plug in your own keys from APIMart, Kie.ai, Volcano Engine, ModelScope, or any compatible relay — or connect local ComfyUI — and settle usage directly with your provider.' },
        { q: 'Does Nomi add any platform fee or surcharge on model calls?', a: 'No Nomi surcharge and no Nomi billing layer. Before generating on the canvas, a hover capsule previews an estimate from public APIMart rates, while final settlement happens directly with your chosen provider.' },
        { q: 'Where can I check reference rates for Kling 3.0, Seedance 2.0, Veo 3.1 Fast, and Suno V6?', a: `Rates verified against vendor public pricing (Kling 3.0, Nano Banana Pro, GPT Image 2) appear in the table above and on the Pricing page. Seedance 2.0, Seedance 2.5, Veo 3.1 Fast, and Suno V6 APIMart rates as of ${PRICE_CHECKED} are listed separately on the Pricing page and estimated live in the canvas composer.` },
        { q: 'Can I preview estimated cost before clicking Generate?', a: 'Yes. Selecting a model, resolution, and duration on the canvas updates the pre-run estimate capsule beside the send button before your task launches.' },
        { q: 'Can I test workflows without paying first?', a: 'Yes — connect free model tiers such as ModelScope or route image/video generation through your own local ComfyUI setup, and use lower-cost draft/sample modes to validate framing before final renders.' },
        { q: 'Why does Nomi avoid blanket lowest-price claims?', a: `Provider pricing moves dynamically and Nomi does not control upstream billing. We publish checked reference sheets stamped with an exact date (${PRICE_CHECKED}) and public source links.` },
      ],
    },
    {
      id: 'providers',
      kicker: '02 / Providers, ComfyUI & MCP',
      title: 'Connecting clouds, local ComfyUI & AI coding agents',
      items: [
        { q: 'How do I connect local or cloud ComfyUI to Nomi?', a: 'Open Settings → Models → Other ways to connect → Local ComfyUI, enter your endpoint (default 127.0.0.1:8188 or a cloud URL), and paste a workflow.json or API JSON export. Nomi parses supported workflow nodes rather than promising universal support for every custom plugin.' },
        { q: 'Which cloud providers work out of the box in Nomi?', a: 'Built-in profiles cover APIMart, Kie.ai, Volcano Engine Ark, ModelScope, Jimeng membership bridging, custom OpenAI-compatible endpoints, and local/cloud ComfyUI.' },
        { q: 'Can I mix different video and image providers inside one film?', a: 'Yes. Both the storyboard table and individual canvas nodes let you assign a different model and provider per shot.' },
        { q: 'What if a brand-new model launches and isn’t in the default list yet?', a: 'Route it via Custom API / ComfyUI right away, or use the bundled model-integration skill with Claude Code or Codex to add its channel schema locally.' },
        { q: 'How do Claude Code, Codex, or Cursor control Nomi?', a: 'Enable MCP in Settings and follow the /docs/mcp/connect-clients guide. External coding assistants drive canvas and storyboard tools through MCP without ever reading your plaintext API keys.' },
        { q: 'What happens if my network drops mid-generation?', a: 'Nomi surfaces a task recovery card that polls and re-fetches completed upstream jobs so you do not blindly re-trigger work. Upstream refund rules depend strictly on each provider.' },
      ],
    },
    {
      id: 'workflow',
      kicker: '03 / Storyboard, Canvas & Agent',
      title: 'Production workflow & agent permissions',
      items: [
        { q: 'What is the end-to-end filmmaking workflow inside Nomi?', a: 'Draft a script or ask the Agent to split it into a storyboard table; lock character and location reference anchors at the top; generate and compare takes on the canvas (or list view); then push approved shots to the timeline with music and captions and export an MP4.' },
        { q: 'How do storyboard table, spatial canvas, and list view differ?', a: 'All three stay synced on one project graph: the storyboard table edits shot prompts, models, and durations row by row; the canvas supports multi-version branching and frame capture; list view gives a scannable overview for large shot counts.' },
        { q: 'How do I keep characters and scenes consistent across shots?', a: 'Lock character, wardrobe, and location sheets in the storyboard consistency strip and cite them with @ mentions in your prompts. Final fidelity depends on the chosen model, so Nomi does not promise guaranteed identical faces.' },
        { q: 'When should I use Sample mode?', a: 'Use sample mode (such as Seedance 2.5 sample mode) to check camera blocking, timing, and composition quickly before switching to 720p, 1080p, or 4K renders.' },
        { q: 'Will the Agent spend money without asking me first?', a: 'By default Nomi runs in Ask-first mode: reversible edits happen directly while any generation or irreversible step waits for confirmation. You can manually switch to Auto-run when desired.' },
        { q: 'Can I add background music, captions, and sound effects before exporting?', a: 'Yes. The Preview timeline includes image, video, audio/music, and caption tracks, and you can generate custom instrumental scores with Suno V6 straight into the project before exporting 1080p MP4.' },
      ],
    },
    {
      id: 'privacy',
      kicker: '04 / Local Storage, Open Source & Limits',
      title: 'Privacy, licensing & what is not supported yet',
      items: [
        { q: 'What does “local-first” mean compared to cloud video tools?', a: 'Every Nomi project is a plain folder on your drive containing scripts, storyboard, canvas state, media, and exports/. There is no Nomi cloud sync or account, though calling cloud models still requires internet access to reach your selected provider.' },
        { q: 'Where are my API keys stored?', a: 'Keys entered in Settings are encrypted at rest inside your local user config directory using your OS keychain (Electron safeStorage) and never sent to Nomi servers.' },
        { q: 'Does Nomi collect telemetry by default?', a: 'Basic anonymous usage diagnostics (whether features worked, failure categories, durations, and app version) are on by default in Mainland China and the US with an in-app notice, while regions requiring prior consent (such as the EU, UK, Switzerland, and South Korea) stay off and ask first. In Mainland China and ask-first regions, including Agent conversations is a separate unchecked option; when enabled, Keys, emails, phone numbers, and paths with your user name are scrubbed locally before upload and deleted after 30 days. You can turn everything off in one click under Settings › General › Privacy & diagnostics, and data is never sold, shared with third parties, or used to train AI models.' },
        { q: 'Does Nomi support precise lip sync right now?', a: 'Not supported yet. For dialogue shots requiring exact mouth synchronization, render the synced clip in a dedicated lip-sync tool first and import it onto Nomi’s timeline.' },
        { q: 'Why does macOS show an unverified developer warning on first launch?', a: 'The macOS package is not notarized by Apple yet. Follow the in-page System Settings → Privacy & Security → Open Anyway instructions on first launch; updates currently require a fresh download.' },
        { q: 'Is there a browser app or mobile version?', a: 'Not supported yet. Nomi runs locally as a desktop app on macOS (Apple Silicon and Intel) and Windows (x64).' },
      ],
    },
  ],
}

const japanese = {
  path: '/ja/faq',
  meta: {
    title: 'Nomiのよくある質問 | 生成料金、モデル接続、素材の保存先',
    description: 'Nomiの利用料、カットごとの費用の見方、ComfyUIやMCPの設定、絵コンテとキャンバスの使い分け、素材の保存先など、映像制作にまつわる24の質問に答えます。',
    imageAlt: 'Nomiのよくある質問',
  },
  eyebrow: 'よくある質問 · 全24件', titleLead: '映像づくりの', titleEmphasis: '疑問に答えます。',
  lede: '使い始める前の料金や接続の疑問から、撮り直しのコツ、エージェントの実行権限、素材の扱いまで。',
  pricingBtn: '料金表を見る', quickstartBtn: '使い方を見る', refTableTitle: '主なモデルの参考料金（詳しくは料金表をご覧ください）',
  groups: [
    {
      id: 'billing', kicker: '01 / 費用', title: '料金と無料で試す方法',
      items: [
        { q: '月額料金なしで使えるのはなぜですか？', a: 'NomiはAGPL-3.0で公開している無料のデスクトップアプリです。登録は不要で、生成料金はご自身のAPIキーで接続したサービスに直接支払います。ローカルのComfyUIも使えます。' },
        { q: '生成料金に手数料が上乗せされますか？', a: 'Nomiの手数料はありません。キャンバスにはAPIMartの公開料金を基にした概算が表示されます。請求額は実際に利用したサービスで確認してください。' },
        { q: 'Kling 3.0やSeedanceの参考料金はどこで見られますか？', a: `上の表ではKling 3.0、Nano Banana Pro、GPT Image 2の公式料金を比較できます。料金ページにはSeedance 2.0と2.5、Veo 3.1 Fast、Suno V6の参考料金も掲載しています（${PRICE_CHECKED}確認）。` },
        { q: '生成前に費用を確認できますか？', a: 'はい。キャンバスでモデル、解像度、尺を選ぶと、送信ボタンの横に概算料金が表示されます。条件を変えると金額も更新されます。' },
        { q: '無料で制作の流れを試せますか？', a: 'ModelScopeなどの無料枠や、手元のComfyUIを使えます。有料モデルで構図を試すなら、低コストのサンプルモードも便利です。' },
        { q: '料金表に確認日があるのはなぜですか？', a: '料金は提供元が変更することがあります。比較した時点と条件がわかるよう、確認日と公開ページへのリンクを添えています。' },
      ],
    },
    {
      id: 'providers', kicker: '02 / 接続', title: 'モデル、ComfyUI、MCP',
      items: [
        { q: 'ComfyUIを接続するには？', a: '設定のモデル一覧で「その他の接続方法」からローカルのComfyUIを選び、接続先（標準は127.0.0.1:8188）かクラウドのURLを入力します。workflow.jsonかAPI形式のJSONを貼り付けてください。一部のカスタムノードには対応していません。' },
        { q: '最初から使える接続先は？', a: 'APIMart、Kie.ai、Volcano Engine Ark、ModelScope、Jimengの会員アカウント、OpenAI互換API、ローカルやクラウドのComfyUIに対応しています。' },
        { q: 'ひとつの作品で複数のサービスを使えますか？', a: 'はい。絵コンテの各行やキャンバスの各ノードで、カットごとにモデルと接続先を選べます。' },
        { q: '一覧にない新しいモデルを使うには？', a: '独自APIやComfyUI経由で接続できます。付属のモデル連携スキルを使い、Claude CodeやCodexに接続設定の追加を頼むこともできます。' },
        { q: 'Claude Code、Codex、Cursorから操作するには？', a: '設定でMCPを有効にし、ガイドの接続手順に沿ってクライアントを設定します。APIキーそのものを外部アシスタントに渡さずに、絵コンテやキャンバスを操作できます。' },
        { q: '生成中に通信が切れたらどうしますか？', a: 'もう一度生成する前に、タスクの復旧カードで接続先の処理状況を確認してください。すでに完了していれば結果を再取得できます。返金条件は各サービスで異なります。' },
      ],
    },
    {
      id: 'workflow', kicker: '03 / 制作', title: '絵コンテとカットの生成',
      items: [
        { q: '脚本から完成までの流れは？', a: '脚本を絵コンテに分け、人物や背景の参照画像を固定します。キャンバスでテイクを比べ、採用したカットをタイムラインに送ります。音楽と字幕を重ねてMP4に書き出せば完成です。' },
        { q: '絵コンテ、キャンバス、リストの使い分けは？', a: '各カットの指示や尺を詰めるなら絵コンテ、テイクを枝分かれさせたりフレームを切り出したりするならキャンバス、全体を見渡すならリストが便利です。編集内容は同期されます。' },
        { q: 'カットが変わっても人物や背景をそろえるには？', a: '絵コンテ上部に人物、衣装、背景の参照カードを固定し、プロンプト内で「@」を使って指定します。再現の精度はモデルによって変わります。' },
        { q: 'サンプルモードはいつ使いますか？', a: '本番の解像度で生成する前に、構図やカメラの動き、間の取り方を確かめたいときに使います。Seedance 2.5などで利用できます。' },
        { q: 'エージェントが確認なしで料金のかかる生成を始めることはありますか？', a: '初期設定では、やり直せる編集はすぐに行い、生成前には確認を求めます。自動実行を選ぶと個別の確認なしで生成が進みます。取り消せない操作は毎回確認します。' },
        { q: '書き出す前に音楽や効果音、字幕を加えられますか？', a: 'はい。プレビューのタイムラインで映像、音声、音楽、字幕を重ねられます。Suno V6で作品に合わせた劇伴をつくり、1080pのMP4に仕上げることもできます。' },
      ],
    },
    {
      id: 'privacy', kicker: '04 / 保存と対応環境', title: 'プライバシーと現在の制限',
      items: [
        { q: 'プロジェクトはどこに保存されますか？', a: '脚本、絵コンテ、キャンバス、素材、書き出した映像はパソコン上の通常のフォルダーに保存されます。Nomiのクラウド同期はありません。外部モデルを使うときは通信が必要で、生成に必要な内容が接続先に送られます。' },
        { q: 'APIキーはどこに保存されますか？', a: 'OSの暗号化機能をElectronのsafeStorage経由で使い、手元のユーザー設定フォルダーに保存します。キーがNomiのサーバーに送られることはありません。' },
        { q: '診断情報は自動で送信されますか？', a: '匿名の基本診断は中国本土と米国では初期設定で有効で、アプリ内に案内が出ます。事前同意が必要な地域では許可するまで無効です。中国本土と事前同意が必要な地域では会話の共有を別途選べます。共有時はキーやメールアドレス、電話番号、ユーザー名を含むパスを端末上で除去し、送信した会話は30日後に削除します。設定の「一般」から診断を無効にできます。' },
        { q: 'セリフに口の動きを合わせられますか？', a: '正確なリップシンクにはまだ対応していません。専用ツールで口の動きを合わせてから、動画をタイムラインに読み込んでください。' },
        { q: 'Macで開発元の警告が出るのはなぜですか？', a: 'Mac版はAppleの公証前です。公式の配布元から入手したことを確認し、「システム設定」→「プライバシーとセキュリティ」→「このまま開く」を選んでください。更新時は最新版をダウンロードします。' },
        { q: 'ブラウザーやスマートフォンでも使えますか？', a: '現在はデスクトップ版のみです。AppleシリコンまたはIntel搭載のMacと、Windows（x64）に対応しています。' },
      ],
    },
  ],
}

const byLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

export function renderFaqPage(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  const crumbs = [
    { name: locale === 'ja' ? 'ホーム' : locale === 'zh-CN' ? '首页' : 'Home', path: '/' },
    { name: locale === 'ja' ? content.footer.faq : locale === 'zh-CN' ? '常见问题' : 'FAQ', path: '/faq' },
  ]
  const anchors = page.groups.map((g) => ({ id: g.id, label: g.title, count: g.items.length }))
  const groupsHtml = page.groups.map((group) => {
    const qaHtml = group.items.map((item) => `<details class="faq-item">
  <summary>${escapeText(item.q)}</summary>
  <p>${escapeText(item.a)}</p>
</details>`).join('\n')
    const tableBlock = group.id === 'billing'
      ? `<div class="faq-price-box"><p class="faq-ref-title">${escapeText(page.refTableTitle)}</p>${renderPriceTable(locale)}</div>`
      : ''
    return `<section class="block faq-group" id="${escapeAttr(group.id)}" aria-labelledby="${escapeAttr(group.id)}-title">
  <div class="wrap">
    <p class="faq-kicker">${escapeText(group.kicker)}</p>
    <h2 id="${escapeAttr(group.id)}-title">${escapeText(group.title)}</h2>
    ${tableBlock}
    <div class="faq-list">${qaHtml}</div>
  </div>
</section>`
  }).join('\n')
  const main = `${renderLibraryHero({
    eyebrow: page.eyebrow,
    titleLead: page.titleLead,
    titleEmphasis: page.titleEmphasis,
    lede: page.lede,
    anchors,
    actions: [
      { label: page.pricingBtn, href: '/pricing', primary: true },
      { label: page.quickstartBtn, href: '/quickstart' },
    ],
    crumbs,
    locale,
  })}
${groupsHtml}
${renderDownloadBand(locale)}`
  const canonical = `${runtimeFacts.siteUrl}${page.path}`
  const faqEntity = {
    '@type': 'FAQPage',
    '@id': `${canonical}#faq`,
    mainEntity: page.groups.flatMap((group) => group.items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    }))),
  }
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: localizedRoutes(page.path),
    breadcrumbs: crumbs.map((c) => ({ name: c.name, path: localizedPath(locale, c.path) })),
    graph: [faqEntity],
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'faq',
    runtimeFacts,
    metadata,
    css: libraryCss() + faqCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

const faqCss = `
.faq-group { padding-block: 44px; border-top: 1px solid var(--line-soft); scroll-margin-top: 72px; }
.faq-kicker { margin: 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.faq-group h2 { margin-top: 8px; font-size: clamp(24px, 2.6vw, 32px); }
.faq-price-box { margin-top: 22px; background: var(--paper); border: 1px solid var(--line); border-radius: 16px; padding: 20px 22px; }
.faq-ref-title { margin: 0 0 12px; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-2); }
.faq-price-box .price-scroll { overflow-x: auto; border: 1px solid var(--line-soft); border-radius: 12px; background: var(--ground); }
.faq-price-box table { width: 100%; border-collapse: collapse; text-align: left; }
.faq-price-box th, .faq-price-box td { padding: 12px 16px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; font-size: 14px; }
.faq-price-box tbody tr:last-child th, .faq-price-box tbody tr:last-child td { border-bottom: 0; }
.faq-price-box thead th { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
.faq-price-box .price-official { color: var(--ink-3); white-space: nowrap; }
.faq-price-box .price-apimart { color: var(--accent); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.faq-price-box .price-unit { display: block; margin-top: 2px; font-size: 12px; color: var(--ink-3); font-weight: 400; }
.faq-price-box .price-note { margin: 10px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-3); }
.faq-list { margin-top: 22px; }
.faq-item { border-top: 1px solid var(--line); padding-block: 18px; }
.faq-item:last-child { border-bottom: 1px solid var(--line); }
.faq-item summary { cursor: pointer; font-weight: 600; font-size: 17px; line-height: 1.5; list-style: none; display: flex; justify-content: space-between; align-items: baseline; gap: 16px; color: var(--ink); }
.faq-item summary::-webkit-details-marker { display: none; }
.faq-item summary::after { content: "+"; font-family: var(--font-mono, var(--font-ui)); font-weight: 500; color: var(--accent); flex-shrink: 0; }
.faq-item[open] summary::after { content: "–"; }
.faq-item p { margin: 10px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.75; max-width: 56em; }
`

export function faqPages() {
  return [{ render: renderFaqPage, output: { 'zh-CN': 'marketing/faq.html', en: 'marketing/en/faq.html' } }]
}
