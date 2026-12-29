// 功能介绍页（/features）：按真实创作工作流展示核心能力；其中剧本、画布改图、版本回溯、导演台、样片试拍、提示词预设、多画幅、音画剪辑八处以单片短循环呈现。
// 只写已合入并可验证的能力；不支持的功能（精确对口型）与平台限制（Mac 未苹果签名）照实说明。保留截图集中在 FEATURE_SHOT_DIMS。
import { localizedRoutes } from './routes.mjs'
import { agentPermissions } from './agent-permissions.mjs'
import { contentByLocale } from './content.mjs'
import { FILMS, filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from './films.mjs'
import { libraryPaths } from './library/data.mjs'
import { lessonLink } from './watch-pages.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const { 'zh-CN': zhPermissions, en: enPermissions } = agentPermissions

/** 未由单片替代的能力保留界面截图（2026-12-07 实采，中英分版本裁切，避开浮动角标）。 */
const FEATURE_SHOT_DIMS = {
  'canvas-list-view': { width: 1200, height: 496 },
  'agent-ask-cards': { width: 1200, height: 850 },
  'agent-permission': { width: 1200, height: 850 },
  'agent-connect-assistant': { width: 1200, height: 919 },
}

function featureShotFor(id, locale) {
  const dims = FEATURE_SHOT_DIMS[id]
  if (!dims) return null
  const suffix = locale === 'zh-CN' ? 'zh' : 'en'
  return { src: `/assets/features-2026-12-07/${id}-${suffix}.webp`, ...dims }
}

const zhCN = {
  path: '/features',
  meta: {
    title: 'Nomi 功能：从分镜表、多版本画布到时间轴的 10 项核心能力',
    description: 'Nomi 10 项核心能力：分镜表直编、定妆参考、画布多版本、列表视图、样片与按 APIMart 公开价预估、Agent 提问确认与权限控制、接外部助手与 ComfyUI、@ 引用素材、时间轴导出 MP4。',
    imageAlt: 'Nomi 功能介绍',
  },
  eyebrow: '功能 · 10 项核心能力',
  titleLead: '一个暗房工作台，',
  titleEmphasis: '把一条片子做完。',
  lede: '从文稿、分镜表、画布多版本到时间轴导出 MP4，都在本地项目文件夹里完成。接入你自己的 APIMart、Kie.ai、火山方舟、魔搭社区、即梦会员或本地 ComfyUI，代码开源（AGPL-3.0）。',
  flowLabel: 'Nomi 的核心能力索引',
  more: '详细了解',
  items: [
    {
      id: 'script-rewrite',
      kicker: '剧本改写',
      film: 'river',
      link: { label: '看快速上手步骤', path: '/quickstart' },
    },
    {
      id: 'storyboard-table',
      kicker: '画布改图与分层',
      film: 'kite',
      link: { label: '看分镜与导演方法', path: libraryPaths.skills },
    },
    {
      id: 'canvas-versions',
      kicker: '角色参考与版本回溯',
      film: 'pelagic',
      link: { label: '客户只说「这一镜不行」，怎么只改这一镜', path: '/docs/guides/redo-one-shot' },
    },
    {
      id: 'director-stage',
      kicker: '导演台三维预演',
      film: 'apex',
      link: null,
    },
    {
      id: 'canvas-list-view',
      kicker: '列表视图',
      title: '在空间画布和总览列表之间一键切换',
      body: '镜头少时在画布上连线和调整构图，镜头多到几十个时一键切到列表视图，按序号总览全部画面、提示词与当前选用的模型。',
      points: ['与画布视图共用同一份镜头数据，切换即同步', '点击单张缩略图可放大重生成或微调参数', '顶部直接新建镜头或一键生成全部未完成镜头'],
      link: { label: '看新手教程', path: '/quickstart' },
    },
    {
      id: 'canvas-sample-mode',
      kicker: '样片试拍',
      film: 'ember',
      link: { label: '算一条 30 秒 AI 广告片要花多少钱', path: '/tools/ai-video-cost-calculator' },
    },
    {
      id: 'agent-ask-cards',
      kicker: 'Agent 提问与确认卡',
      title: '拿不准先问你，计划清楚再动手',
      body: 'Nomi 能读取你当前画布上的镜头、资产和文稿；遇到分支选择或批量生成前，会在右侧面板给出结构化选项与确认卡，而不是盲目乱跑。',
      points: ['读取画布已有镜头，接着拆参考片或检查连线', '可配置自己的推理模型与项目 Skill 提示', '断线或超时支持重连取回上游已完成的任务结果'],
      link: { label: '看 Agent 导演技能', path: libraryPaths.skills },
    },
    {
      id: 'agent-permission',
      kicker: 'Agent 权限控制',
      title: '花钱之前问不问你，两档随时切',
      body: '在 Agent 面板右下角直接切换自动化边界，把不可逆的生成花费牢牢握在自己手里。',
      points: [`${zhPermissions.defaultLabel}：${zhPermissions.requestWhy}`, `${zhPermissions.direct}：${zhPermissions.directWhy}`],
      link: null,
    },
    {
      id: 'agent-connect-assistant',
      kicker: '接入外部助手与 ComfyUI',
      title: '接你自己的 Key、中转站、ComfyUI 与外部助手',
      body: '一个设置窗口统一管理多家生图/生视频渠道：可填入 APIMart、Kie.ai、火山方舟、魔搭社区、即梦会员或任意 OpenAI 兼容接口，也可接入本机/云端 ComfyUI 工作流；还可连接 Claude Code、Codex 在本机驱动画布。',
      points: ['所有 API Key 均在 Nomi 内录入并加密存放在本机配置目录', '直接粘贴 ComfyUI 的 workflow.json / API JSON 解析节点', '外部助手通过 MCP 协作，不读取你电脑里的私钥原文'],
      link: { label: '看外部助手接入文档', path: '/docs/mcp/connect-clients' },
    },
    {
      id: 'assets-mention-reference',
      kicker: '提示词预设与 / 复用',
      film: 'roast',
      link: { label: '浏览提示词与预设', path: libraryPaths.prompts },
    },
    {
      id: 'timeline-send-to',
      kicker: '多画幅与时间轴导出',
      film: 'polar',
      link: { label: 'AI 出的镜头怎么送进剪映接着剪', path: '/docs/guides/send-to-jianying' },
    },
    {
      id: 'timeline-audio',
      kicker: '音画同步剪辑',
      film: 'tempo',
      link: null,
    },
  ],
  limitsTitle: '现在还做不到的',
  limits: [
    '精确对口型、唇形同步：目前不支持。',
    'Mac 安装包尚未苹果公证签名：首次打开请右键「打开」，版本更新需重新下载安装。',
  ],
  localTitle: '项目、文件与 Key 都留在你这里',
  localBody: '不用注册 Nomi 账号。项目、素材与加密密钥只留在你电脑上；基础匿名诊断在中国大陆默认开启并告知（Agent 对话内容需单独勾选并先在本机脱敏、30 天后删除），需先征询的地区默认询问，随时可在设置里一键关闭。每个项目就是你硬盘上的一个文件夹，代码遵循 AGPL-3.0 协议全部开源。',
}

const english = {
  path: '/en/features',
  meta: {
    title: 'Nomi Features: 10 Core Capabilities from Storyboard to MP4 Export',
    description: '10 core Nomi capabilities: storyboard table, look-dev anchors, multi-version canvas, sample pre-runs, agent approvals, ComfyUI & MP4 export.',
    imageAlt: 'Nomi features overview',
  },
  eyebrow: 'Features · 10 Core Capabilities',
  titleLead: 'One darkroom studio',
  titleEmphasis: 'to finish a whole film.',
  lede: 'From script and storyboard to multi-version canvas and local MP4 export, every file stays in a project folder on your disk. Plug in APIMart, Kie.ai, Volcano Engine Ark, ModelScope, Jimeng membership, or local ComfyUI. Open source under AGPL-3.0.',
  flowLabel: 'Index of Nomi’s core capabilities',
  more: 'Learn more',
  items: [
    {
      id: 'script-rewrite',
      kicker: 'Script rewrite',
      film: 'river',
      link: { label: 'Walk through quickstart', path: '/quickstart' },
    },
    {
      id: 'storyboard-table',
      kicker: 'Canvas layer editing',
      film: 'kite',
      link: { label: 'Browse directing skills', path: libraryPaths.skills },
    },
    {
      id: 'canvas-versions',
      kicker: 'References & versions',
      film: 'pelagic',
      link: { label: 'Redo only one shot without breaking the edit', path: '/docs/guides/redo-one-shot' },
    },
    {
      id: 'director-stage',
      kicker: '3D Director Stage',
      film: 'apex',
      link: null,
    },
    {
      id: 'canvas-list-view',
      kicker: 'List view',
      title: 'Toggle smoothly between spatial canvas and clean shot overview',
      body: 'Arrange camera flow freely on the infinite canvas, or switch to List view to scan dozens of shots, captions, and assigned models in one screen.',
      points: ['Backed by the exact same shot graph — switches stay synchronized', 'Open any card to tweak prompts or rerun individual clips', 'Create new shots or launch remaining clips from the top bar'],
      link: { label: 'Read the quickstart', path: '/quickstart' },
    },
    {
      id: 'canvas-sample-mode',
      kicker: 'Look-test stills',
      film: 'ember',
      link: { label: 'Estimate a 30-second AI ad cost', path: '/tools/ai-video-cost-calculator' },
    },
    {
      id: 'agent-ask-cards',
      kicker: 'Agent ask cards',
      title: 'Structured questions and plan checks before running batches',
      body: 'Nomi reads your script, storyboard, and active canvas nodes, using structured ask cards in the right-hand sidebar to confirm plans when decisions branch.',
      points: ['Understands existing shots so it continues rather than restarts', 'Pick your own reasoning model and custom workflow skills', 'Supports re-fetching completed upstream jobs if a connection drops'],
      link: { label: 'See agent skills', path: libraryPaths.skills },
    },
    {
      id: 'agent-permission',
      kicker: 'Agent permissions',
      title: 'Decide when Nomi asks before spending credits',
      body: 'Toggle the permission tier right inside the Agent composer so irreversible actions follow your exact comfort level.',
      points: [`${enPermissions.defaultLabel} — ${enPermissions.requestWhy}`, `${enPermissions.direct} — ${enPermissions.directWhy}`],
      link: null,
    },
    {
      id: 'agent-connect-assistant',
      kicker: 'External assistants & ComfyUI',
      title: 'Connect your keys, custom relays, local ComfyUI, and coding agents',
      body: 'One settings hub links APIMart, Kie.ai, Volcano Engine Ark, ModelScope, Jimeng membership, OpenAI-compatible relays, or local/cloud ComfyUI — plus MCP integration for Claude Code or Codex.',
      points: ['API keys are entered in Nomi and stored encrypted locally via OS keychain', 'Paste ComfyUI workflow.json or API JSON exports directly', 'External assistants drive canvas tools without seeing your raw API keys'],
      link: { label: 'Read MCP setup docs', path: '/docs/mcp/connect-clients' },
    },
    {
      id: 'assets-mention-reference',
      kicker: 'Prompt presets & / recall',
      film: 'roast',
      link: { label: 'Explore prompts & presets', path: libraryPaths.prompts },
    },
    {
      id: 'timeline-send-to',
      kicker: 'Aspect ratios & timeline',
      film: 'polar',
      link: { label: 'Send AI shots to Jianying for final polish', path: '/docs/guides/send-to-jianying' },
    },
    {
      id: 'timeline-audio',
      kicker: 'Audio timing edit',
      film: 'tempo',
      link: null,
    },
  ],
  limitsTitle: 'What Nomi doesn’t support yet',
  limits: [
    'Precise lip-sync / mouth synchronization: not supported yet.',
    'macOS build is not notarized by Apple yet: use right-click → Open on first launch, and install updates manually.',
  ],
  localTitle: 'Files, projects, and keys stay on your disk',
  localBody: 'No Nomi account required. Projects, media, and encrypted keys stay on your disk; basic anonymous diagnostics are on by default in Mainland China and the US with clear notice (Agent conversations stay separate and opt-in outside the US, scrubbed locally before upload and deleted after 30 days), ask-first in consent-required regions, and toggleable in one click under Settings. Every project is a plain folder on your drive, and the full codebase is open source under AGPL-3.0.',
}

const japanese = {
  path: '/ja/features',
  meta: {
    title: 'Nomiの10の機能 | 絵コンテからMP4の書き出しまで',
    description: '絵コンテでのカット割り、人物の参照設定、テイクの比較、試し撮り、生成前の料金確認、ComfyUIとの連携、MP4への書き出しまで、Nomiの10の機能を画面付きで紹介します。',
    imageAlt: 'Nomiの主な機能',
  },
  eyebrow: '主な機能 · 10選', titleLead: '絵コンテから', titleEmphasis: '一本の映像へ。',
  lede: '脚本をカットに分け、キャンバスでテイクを比べて、MP4に書き出すまで。すべての素材は手元のプロジェクトフォルダーで管理できます。画面例は英語版です。',
  flowLabel: '主な機能から選ぶ', more: '詳しく見る',
  items: [
    {
      id: 'script-rewrite', kicker: '脚本の書き換え', film: 'river',
      link: { label: '使い方を見る', path: '/quickstart' },
    },
    {
      id: 'storyboard-table', kicker: 'ポスターの部分修正', film: 'kite',
      link: { label: '演出スキル集（英語）', path: libraryPaths.skills },
    },
    {
      id: 'canvas-versions', kicker: '参照とテイク管理', film: 'pelagic',
      link: { label: '演出プロンプト集（英語）', path: libraryPaths.prompts },
    },
    {
      id: 'director-stage', kicker: '3D演出台プレビュー', film: 'apex',
      link: null,
    },
    {
      id: 'canvas-list-view', kicker: 'リスト表示', title: '自由に並べて、一覧で見直す',
      body: 'キャンバスでカメラの流れを考えたら、リストに切り替えて各カットの内容やモデルをまとめて確認できます。',
      points: ['どちらの表示で編集しても変更が反映される', 'カードから指示を修正してカット単位で再生成', '上部のツールバーからカットを追加し、残りをまとめて生成'],
      link: { label: '使い方を見る', path: '/quickstart' },
    },
    {
      id: 'canvas-sample-mode', kicker: '静止画の試し撮り', film: 'ember',
      link: { label: 'モデルを選ぶ', path: libraryPaths.models },
    },
    {
      id: 'agent-ask-cards', kicker: 'エージェントとの対話', title: 'まとめて生成する前に方針を確認',
      body: 'エージェントが脚本や絵コンテ、選択中のノードを読み取り、判断が必要なところで右側のパネルに質問を表示します。',
      points: ['既存のカットを生かして続きを作成', '推論モデルや制作スキルを自分で選択', '接続が切れた場合も完了済みの結果を再取得'],
      link: { label: 'スキル一覧（英語）', path: libraryPaths.skills },
    },
    {
      id: 'agent-permission', kicker: '実行権限', title: '生成の前に確認するかを選べる',
      body: 'エージェントの入力欄で確認方法を切り替えられます。取り消せない操作はどちらの設定でも毎回確認します。',
      points: ['初期設定では文章の修正やノードの配置はすぐに反映し、生成前に確認します。', '自動実行では続けて生成します。失敗が続いたり計画から外れたりすると一時停止します。文書の絵コンテ案からの生成は一括処理ごとに確認します。'],
      link: null,
    },
    {
      id: 'agent-connect-assistant', kicker: '外部ツールとの連携', title: 'ComfyUIや外部のAIをつなぐ',
      body: 'APIMart、Kie.ai、Volcano Engine Ark、ModelScope、Jimengの会員アカウント、OpenAI互換API、ローカルやクラウドのComfyUIを設定できます。',
      points: ['APIキーはOSの機能で暗号化して手元に保存', 'ComfyUIのworkflow.jsonやAPI形式のJSONを貼り付けて読み込み', 'MCP経由でClaude CodeやCodexからAPIキーを見せずに操作'],
      link: { label: 'MCPの接続手順（英語）', path: '/docs/mcp/connect-clients' },
    },
    {
      id: 'assets-mention-reference', kicker: 'プリセットと / 呼び出し', film: 'roast',
      link: { label: 'プロンプト集を見る（英語）', path: libraryPaths.prompts },
    },
    {
      id: 'timeline-send-to', kicker: '縦横比の再構成と書き出し', film: 'polar',
      link: { label: '最初の作品をつくる（英語）', path: '/docs/start/first-project' },
    },
    {
      id: 'timeline-audio', kicker: '音のタイミング調整', film: 'tempo',
      link: null,
    },
  ],
  limitsTitle: '現在の制限',
  limits: ['セリフに口の動きを正確に合わせるリップシンクには未対応です。', 'Mac版はAppleの公証前です。初回起動の手順を確認し、更新時は最新版をダウンロードしてください。'],
  localTitle: 'プロジェクトも素材も手元に保存',
  localBody: 'Nomiのアカウントは不要です。APIキーは暗号化して保存します。匿名の診断情報は中国本土と米国では初期設定で有効で、事前同意が必要な地域では許可を求めます。米国外での会話の共有は別途選択できます。設定からいつでも無効にできます。ソースコードはAGPL-3.0で公開しています。',
}

const featuresByLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

export function assertFeaturesParity() {
  const sig = (locale) => featuresByLocale[locale].items.map((item) => `${item.id}:${item.film ?? 'shot'}`).join(',')
  if (sig('zh-CN') !== sig('en') || sig('en') !== sig('ja')) throw new Error('Locale parity error in features items')
  for (const item of zhCN.items) {
    if (item.film) {
      if (!FILMS[item.film]) throw new Error(`Feature ${item.id} references unknown film: ${item.film}`)
      continue
    }
    for (const locale of Object.keys(featuresByLocale)) {
      if (!featureShotFor(item.id, locale)) throw new Error(`Feature ${item.id} (${locale}) has no screenshot`)
    }
  }
}

export function renderFeatures(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = featuresByLocale[locale]
  const flow = `<nav class="flow" aria-label="${escapeAttr(page.flowLabel)}"><ol>${page.items.map((item) => `<li><a href="#${escapeAttr(item.id)}">${escapeText(item.kicker)}</a></li>`).join('')}</ol></nav>`
  let shotIndex = 0
  const sections = page.items.map((item, index) => {
    if (item.film) {
      return renderFilmShowcase({
        filmKey: item.film,
        locale,
        id: item.id,
        link: item.link,
        extraHtml: lessonLink(item.id, locale),
        eager: index === 0,
        tag: 'article',
        className: 'film-showcase',
        wrap: false,
      })
    }
    const shot = featureShotFor(item.id, locale)
    const flip = shotIndex++ % 2 ? ' flip' : ''
    const link = item.link ? `<a class="feature-link" href="${escapeAttr(localizedPath(locale, item.link.path))}">${escapeText(item.link.label)} →</a>` : ''
    return `<article class="pair feature-row${flip}" id="${escapeAttr(item.id)}">
  <div class="feature-copy">
    <h2>${escapeText(item.title)}</h2>
    <p class="body">${escapeText(item.body)}</p>
    <ul class="feature-points">${item.points.map((point) => `<li>${escapeText(point)}</li>`).join('')}</ul>
    ${link}${lessonLink(item.id, locale)}
  </div>
  <figure class="feature-shot"><img src="${escapeAttr(shot.src)}" alt="${escapeAttr(item.title)}" width="${shot.width}" height="${shot.height}" loading="lazy" decoding="async" /></figure>
</article>`
  }).join('\n')
  const main = `${renderLibraryHero({ eyebrow: page.eyebrow, titleLead: page.titleLead, titleEmphasis: page.titleEmphasis, lede: page.lede, locale })}
<section class="block features-body">
  <div class="wrap">
    ${flow}
    ${sections}
    <div class="feature-limits">
      <div><h2>${escapeText(page.limitsTitle)}</h2><ul>${page.limits.map((limit) => `<li>${escapeText(limit)}</li>`).join('')}</ul></div>
      <div><h2>${escapeText(page.localTitle)}</h2><p>${escapeText(page.localBody)}</p></div>
    </div>
    ${renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: true, wrap: false })}
  </div>
</section>
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: localizedRoutes(page.path),
    breadcrumbs: [{ name: locale === 'ja' ? 'ホーム' : locale === 'zh-CN' ? '首页' : 'Home', path: localizedPath(locale, '/') }, { name: page.eyebrow, path: page.path }],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'features', runtimeFacts, metadata, css: libraryCss() + filmShowcaseCss + featuresCss, main, alternateHref: featuresByLocale[otherLocale(locale)].path })
}

const featuresCss = `
.features-body { padding-block: 24px 56px; }
.flow ol { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
.flow li { display: flex; align-items: center; }
.flow a {
  display: inline-flex; align-items: center; padding: 7px 14px;
  border: 1px solid var(--line); border-radius: 999px; background: var(--paper);
  font-family: var(--font-ui); font-size: 13px; text-decoration: none; color: var(--ink-2);
  transition: border-color .16s ease, color .16s ease, background .16s ease;
}
.flow a:hover { border-color: var(--accent); color: var(--ink); background: var(--bg-soft, #1A1A1D); }
.feature-row { padding-block: 64px; border-bottom: 1px solid var(--line-soft); }
@media (max-width: 768px) { .feature-row { padding-block: 40px; } }
.feature-row h2 { margin: 0; font-size: clamp(24px, 2.6vw, 32px); line-height: 1.2; }
.feature-row .body { margin-top: 12px; color: var(--ink-2); }
.feature-points { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 9px; }
.feature-points li { position: relative; padding-left: 22px; color: var(--ink-2); font-size: 15px; line-height: 1.55; }
.feature-points li::before {
  content: ""; position: absolute; left: 2px; top: 0.56em;
  width: 10px; height: 5px; border-left: 1.8px solid var(--accent); border-bottom: 1.8px solid var(--accent);
  transform: rotate(-45deg);
}
.feature-link {
  display: inline-flex; align-items: center; gap: 6px; margin-top: 20px;
  font-family: var(--font-ui); font-size: 14px; font-weight: 500; color: var(--accent); text-decoration: none;
}
.feature-link:hover { text-decoration: underline; }
.feature-link + .feature-link { display: flex; width: fit-content; margin-top: 12px; }
.feature-shot {
  margin: 0; border-radius: var(--radius-lg); overflow: hidden;
  border: 1px solid var(--line); background: var(--ground);
}
.feature-shot img { width: 100%; height: auto; display: block; }
.feature-limits { margin-top: 52px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
@media (max-width: 760px) { .feature-limits { grid-template-columns: 1fr; } }
.feature-limits > div { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 24px 26px; }
.feature-limits h2 { margin: 0; font-size: 20px; }
.feature-limits ul, .feature-limits p { margin: 12px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.65; }
.feature-limits ul { padding-left: 1.2em; display: grid; gap: 6px; }
`

export function featurePages() {
  return [{ render: renderFeatures, output: { 'zh-CN': 'marketing/features.html', en: 'marketing/en/features.html' } }]
}
