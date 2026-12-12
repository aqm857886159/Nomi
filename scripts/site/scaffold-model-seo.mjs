#!/usr/bin/env node
// Repeatable SEO dossier scaffolder for newly launched Nomi models.
// Reads `marketing/data/site-data.json` and writes valid bilingual `.zh-CN.md` + `.en.md`
// skeletons matching `scripts/marketing/library/editorial.mjs` and `check-site-editorial.mjs`.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { repoRoot } from '../marketing/html-scan.mjs'
import { isBenchmarkLeaderboardUrl } from '../marketing/library/benchmarks.mjs'
import { catalogEligibleModels } from '../marketing/library/data.mjs'
import {
  EDITORIAL_LOCALES,
  SECTION_HEADINGS,
  editorialFileName,
  hostOf,
  isNonOfficialHost,
  isPlaceholderHost,
} from '../marketing/library/editorial.mjs'
import { fitDescription } from '../marketing/seo-limits.mjs'
import { modelIntroStatus } from './model-intro-status.mjs'

const FAMILY_DOCS = [
  { match: /^(seedance|seedream)/i, makerZh: '字节跳动 Seed（TODO 核对模型系列）', makerEn: 'ByteDance Seed (TODO verify)', url: 'https://seed.bytedance.com/' },
  { match: /^(kling|kolors)/i, makerZh: '快手可灵 AI', makerEn: 'Kuaishou Kling AI', url: 'https://app.klingai.com/' },
  { match: /^(veo|nano-banana|gemini|imagen)/i, makerZh: 'Google DeepMind', makerEn: 'Google DeepMind', url: 'https://blog.google/technology/ai/' },
  { match: /^(wan|happywan|qwen)/i, makerZh: '阿里通义 Wan / 团队（TODO 核对）', makerEn: 'Alibaba Tongyi / Wan Team (TODO verify)', url: 'https://wan.video/' },
  { match: /^minimax/i, makerZh: 'MiniMax', makerEn: 'MiniMax', url: 'https://platform.minimaxi.com/' },
  { match: /^magi/i, makerZh: 'Sand.ai', makerEn: 'Sand.ai', url: 'https://sand.ai/' },
  { match: /^(gpt-image|sora)/i, makerZh: 'OpenAI', makerEn: 'OpenAI', url: 'https://openai.com/' },
  { match: /^flux/i, makerZh: 'Black Forest Labs', makerEn: 'Black Forest Labs', url: 'https://bfl.ai/' },
  { match: /^runway/i, makerZh: 'Runway', makerEn: 'Runway', url: 'https://runwayml.com/' },
  { match: /^vidu/i, makerZh: '生数科技 Vidu', makerEn: 'ShengShu Vidu', url: 'https://www.vidu.com/' },
  { match: /^pixverse/i, makerZh: '爱诗科技 PixVerse', makerEn: 'PixVerse', url: 'https://app.pixverse.ai/' },
  { match: /^luma/i, makerZh: 'Luma AI', makerEn: 'Luma AI', url: 'https://lumalabs.ai/' },
  { match: /^grok/i, makerZh: 'xAI', makerEn: 'xAI', url: 'https://x.ai/' },
  { match: /^midjourney/i, makerZh: 'Midjourney', makerEn: 'Midjourney', url: 'https://www.midjourney.com/' },
]

function validateCustomSourceUrl(rawUrl) {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  const host = hostOf(url)
  if (!host) {
    throw new Error(`--source 必须是有效的 http(s) 官方模型页网址（现在是 ${JSON.stringify(rawUrl)}）。`)
  }
  if (isPlaceholderHost(host)) {
    throw new Error(`--source 不能使用占位地址（${host}），请传入真实官方模型页网址。`)
  }
  if (isNonOfficialHost(host)) {
    throw new Error(`--source 的 ${host} 不是厂商或供应商官方站点，请传入官方模型页网址。`)
  }
  if (isBenchmarkLeaderboardUrl(url)) {
    throw new Error(`--source 应填写厂商官方模型页或发布文档网址，不要填评测榜单页（${url}）。`)
  }
  return url
}

function inferVendorMeta(model, { sourceUrl = null } = {}) {
  const familyKey = `${model.family || ''} ${model.slug || ''}`
  const hit = FAMILY_DOCS.find((entry) => entry.match.test(familyKey))
  const resolvedSource = sourceUrl != null ? validateCustomSourceUrl(sourceUrl) : null
  if (hit) {
    return resolvedSource ? { ...hit, url: resolvedSource } : hit
  }
  if (!resolvedSource) {
    throw new Error(`未内置「${model.slug}」所属厂商的官方出处，不生成占位链接；请加上 --source <官方模型页网址> 后重试。`)
  }
  const firstVendor = model.vendors.find((vendor) => vendor.authType !== 'none')?.name || 'Vendor'
  return {
    makerZh: `${firstVendor}（TODO 补全原厂名称）`,
    makerEn: `${firstVendor} (TODO verify maker)`,
    url: resolvedSource,
  }
}

function formatDuration(duration) {
  if (!duration) return null
  if (typeof duration === 'object' && !Array.isArray(duration)) {
    const min = duration.min ?? duration.minSeconds
    const max = duration.max ?? duration.maxSeconds
    if (min != null && max != null) return `${min}–${max}s`
  }
  if (Array.isArray(duration) && duration.length) return `${duration.join(' / ')}s`
  return null
}

function formatRefs(references, locale) {
  if (!references || typeof references !== 'object') return locale === 'zh-CN' ? '暂未开放参考位' : 'No reference slots'
  const entries = Object.entries(references).filter(([, count]) => Number(count) > 0)
  if (!entries.length) return locale === 'zh-CN' ? '纯文本生成' : 'Text prompt only'
  return entries.map(([key, count]) => `${key}: ${count}`).join(locale === 'zh-CN' ? '、' : ', ')
}

function summarizeFacts(model, locale) {
  const facts = model.facts ?? {}
  const resolutions = (facts.resolutions ?? []).join(' / ') || (locale === 'zh-CN' ? '待补充' : 'TBD')
  const ratios = (facts.aspectRatios ?? []).slice(0, 6).join(' · ') || (locale === 'zh-CN' ? '待补充' : 'TBD')
  const duration = formatDuration(facts.durationSeconds)
  const audio = facts.audio
    ? (locale === 'zh-CN' ? '支持原生音画同步' : 'native audio sync supported')
    : (locale === 'zh-CN' ? '无内置音轨' : 'silent output')
  const refs = formatRefs(facts.references, locale)
  const channels = model.vendors.filter((vendor) => vendor.authType !== 'none').map((vendor) => vendor.name).join(locale === 'zh-CN' ? '、' : ', ')

  if (locale === 'zh-CN') {
    const parts = [`分辨率 ${resolutions}`, `参考位 ${refs}`]
    if (duration) parts.push(`时长 ${duration}`)
    if (model.kind === 'video') parts.push(audio)
    return { summary: parts.join('，'), resolutions, ratios, duration, audio, refs, channels }
  }
  const parts = [`resolutions ${resolutions}`, `refs ${refs}`]
  if (duration) parts.push(`duration ${duration}`)
  if (model.kind === 'video') parts.push(audio)
  return { summary: parts.join(', '), resolutions, ratios, duration, audio, refs, channels }
}

function pickRelatedModels(model, eligible) {
  const tierRank = { flagship: 0, value: 1, companion: 2 }
  return eligible
    .filter((peer) => peer.slug !== model.slug)
    .sort((left, right) => {
      const sameKind = Number(right.kind === model.kind) - Number(left.kind === model.kind)
      if (sameKind !== 0) return sameKind
      return (tierRank[left.lifecycle] ?? 3) - (tierRank[right.lifecycle] ?? 3)
    })
    .slice(0, 3)
    .map((peer) => peer.slug)
}

export function buildModelDraft({ model, locale, peers, today, sourceUrl = null }) {
  const isZh = locale === 'zh-CN'
  const vendorMeta = inferVendorMeta(model, { sourceUrl })
  const facts = summarizeFacts(model, locale)
  const isVideo = model.kind === 'video'
  const kindLabel = isZh ? (isVideo ? 'AI 视频生成模型' : 'AI 图像生成模型') : (isVideo ? 'AI video generation model' : 'AI image generation model')

  const headline = isZh
    ? `${model.label} 已接入 Nomi，可搭配 ${facts.channels} 自备 API Key 直跑（${facts.summary}）`
    : `${model.label} via ${facts.channels} with your own API key (${facts.summary})`

  const description = fitDescription(
    isZh
      ? `${model.label} 实测解析：支持 ${facts.summary}，在 Nomi 自备 API Key 直连工作台，查看适用场景、参考评测、提示词与同类对比。`
      : `${model.label} workflow guide in Nomi: ${facts.summary}. Review capabilities, public benchmarks, copyable prompts, known limits, and model tradeoffs.`,
    { locale },
  )

  const verdict = isZh
    ? `${model.label} 是一款定位清晰的 ${kindLabel}，在 Nomi 中已接入 ${facts.channels}（${facts.summary}）。[TODO：补入一句核实后的核心强项与适用分档结论]`
    : `${model.label} is a ${kindLabel} connected in Nomi through ${facts.channels} (${facts.summary}). [TODO: add a one-sentence verified positioning summary.]`

  const front = {
    model: model.canonicalId,
    name: model.label,
    maker: isZh ? vendorMeta.makerZh : vendorMeta.makerEn,
    checkedAt: today,
    headline,
    description,
    verdict,
    bestFor: isZh
      ? [
          `需要在同一工程内调用 ${model.label}（${facts.summary}）的分镜与测试工作流。`,
          `已有 ${facts.channels} API Key，希望按官方协议直连而不叠加第三方订阅费的创作者。`,
        ]
      : [
          `Teams testing ${model.label} (${facts.summary}) inside an editable timeline alongside peer models.`,
          `Creators holding a ${facts.channels} API key who want direct key routing without extra subscription layers.`,
        ],
    notFor: isZh
      ? [
          '[TODO：补入核实后的明确短板，如未覆盖的模式、参考槽位上限或稳定性边界。]',
          '不接受未经实测核对便直接锁死唯一主力管线的商业终片任务。',
        ]
      : [
          '[TODO: replace with verified capability gaps such as unsupported modes or stability limits.]',
          'Final client delivery without first running a side-by-side pilot shot against peer models.',
        ],
    evaluation: [
      {
        source: isZh ? '[TODO：填写官方技术报告或厂商评测出处]' : '[TODO: verified official technical report]',
        date: today,
        claim: isZh ? '待补官方原文指标（榜单评测请改用 benchmark + rank/elo/ci/votes）' : 'Pending verified official claim (use benchmark + rank/elo/ci/votes for leaderboards)',
        summary: isZh
          ? `当前已从代码档案核对 Nomi 渠道暴露参数：${facts.summary}；公开榜单请改用 benchmarks.mjs 里的 benchmark id 与精确数字字段。`
          : `Nomi channel capabilities verified from schema (${facts.summary}); for public leaderboards use a registered benchmark id from benchmarks.mjs with exact numeric fields.`,
        url: vendorMeta.url,
      },
    ],
    cases: [
      {
        title: isZh ? `${model.label} 基础镜头 / 出图基准测试` : `${model.label} Baseline Shot Test`,
        scenario: isZh ? '上线首轮控制变量对比测试' : 'Initial controlled comparison run in Nomi',
        settings: `${facts.resolutions} · ${facts.ratios}`,
        prompt: isZh
          ? `[TODO 替换为已验证提示词] 主体动作清晰，固定或缓慢推镜，保留真实物理光影与材质纹理，测试 ${model.label} 的构图与指令遵循稳定性。`
          : `[TODO replace with verified prompt] Clear single subject and action, subtle camera push-in, natural directional lighting, realistic texture continuity test for ${model.label}.`,
      },
    ],
    faqs: [
      {
        q: isZh ? `Nomi 中怎么连接并使用 ${model.label}？` : `How do I run ${model.label} inside Nomi?`,
        a: isZh
          ? `在 Nomi 设置里填入 ${facts.channels} 的 API Key 后，即可在节点面板选择 ${model.label} 生成素材并直接拖入时间线。`
          : `Add your ${facts.channels} API key in Nomi settings, pick ${model.label} in the canvas inspector, and send outputs straight to your timeline.`,
      },
      {
        q: isZh ? `${model.label} 在 Nomi 当前开放了哪些规格？` : `Which ${model.label} specs are wired in Nomi right now?`,
        a: isZh
          ? `当前渠道支持 ${facts.summary}，可用画面比例包含 ${facts.ratios}。`
          : `Wired channel specs include ${facts.summary}, with aspect ratios such as ${facts.ratios}.`,
      },
    ],
    ...(peers.length ? { relatedModels: peers } : {}),
    sources: [
      {
        title: isZh ? `${model.label} 官方发布与技术文档（TODO 核对精确文章链接）` : `${model.label} Official Release & Docs (TODO verify exact article URL)`,
        url: vendorMeta.url,
      },
    ],
  }

  const headings = SECTION_HEADINGS[locale]
  const body = isZh
    ? [
        `## ${headings[0]}`,
        '',
        `[TODO：结合 ${vendorMeta.url} 与模型实际档案补充发布定位与核心升级；当前 Nomi 已通过 ${facts.channels} 接入该模型。]`,
        '',
        `## ${headings[1]}`,
        '',
        `- 已验证支持规格：${facts.summary}。`,
        '- [TODO：补充 2–3 条经过实测验证的高胜率创作场景。]',
        '',
        `## ${headings[2]}`,
        '',
        `- 先围绕明确主体、镜头景别与光线条件写提示词，再逐步加参考图或约束（参考槽位：${facts.refs}）。`,
        '- [TODO：补入该模型独有的控制语法、分段参数或官方推荐结构。]',
        '',
        `## ${headings[3]}`,
        '',
        `- 当前 Nomi 渠道开放比例：${facts.ratios}。`,
        '- [TODO：写明实测边界、尚未接通的子模式以及与同类模型的取舍。]',
        '',
      ].join('\n')
    : [
        `## ${headings[0]}`,
        '',
        `[TODO: summarize official release positioning from ${vendorMeta.url}; ${model.label} is wired in Nomi via ${facts.channels}.]`,
        '',
        `## ${headings[1]}`,
        '',
        `- Verified channel capabilities: ${facts.summary}.`,
        '- [TODO: add 2–3 proven production use cases grounded in official documentation or hands-on runs.]',
        '',
        `## ${headings[2]}`,
        '',
        `- Start with clear subject, framing, and lighting cues before layering constraints (reference capacity: ${facts.refs}).`,
        '- [TODO: document model-specific syntax, tags, or cadence guidance.]',
        '',
        `## ${headings[3]}`,
        '',
        `- Supported aspect ratios in Nomi: ${facts.ratios}.`,
        '- [TODO: list honest channel limits, unwired sub-modes, and tradeoffs against peer models.]',
        '',
      ].join('\n')

  const yamlText = yaml.dump(front, { lineWidth: 1000, noRefs: true, quotingType: '"' }).trimEnd()
  return `---\n${yamlText}\n---\n${body}`
}

export function scaffoldModelFiles(data, slug, {
  outDir = path.join(repoRoot, 'marketing/content/models'),
  today = new Date().toISOString().slice(0, 10),
  force = false,
  sourceUrl = null,
} = {}) {
  const model = data.models.find((entry) => entry.slug === slug)
  if (!model) {
    throw new Error(`Model "${slug}" not found in site-data.json. Check exact slug with --list-missing.`)
  }
  const eligible = catalogEligibleModels(data)
  if (!eligible.some((entry) => entry.slug === slug)) {
    throw new Error(`Model "${slug}" (${model.lifecycle}) is not catalog-eligible (must be recognized, non-legacy, with an API-key vendor).`)
  }

  // 先核验厂商出处，未知家族且未传 --source 时绝不建目录或写文件
  inferVendorMeta(model, { sourceUrl })
  const peers = pickRelatedModels(model, eligible)
  const drafts = []

  for (const locale of EDITORIAL_LOCALES) {
    const fileName = editorialFileName(slug, locale)
    const filePath = path.join(outDir, fileName)
    if (!force && fs.existsSync(filePath)) {
      throw new Error(`Refusing to overwrite existing editorial file: ${filePath} (pass --force to replace).`)
    }
    const content = buildModelDraft({ model, locale, peers, today, sourceUrl })
    drafts.push({ locale, fileName, filePath, content })
  }

  fs.mkdirSync(outDir, { recursive: true })
  const created = []
  for (const draft of drafts) {
    fs.writeFileSync(draft.filePath, draft.content, 'utf8')
    created.push({ locale: draft.locale, fileName: draft.fileName, filePath: draft.filePath })
  }

  return { slug, canonicalId: model.canonicalId, created }
}

function parseOption(args, flag, fallback = null) {
  const prefix = `${flag}=`
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag) {
      const next = args[i + 1]
      return next && !next.startsWith('-') ? next : ''
    }
    if (args[i].startsWith(prefix)) {
      return args[i].slice(prefix.length)
    }
  }
  return fallback
}

function printHelp() {
  console.log(`Usage: node scripts/site/scaffold-model-seo.mjs <slug> [--source <url>] [options]
       node scripts/site/scaffold-model-seo.mjs --list-missing [--site-data <path>]

Options:
  --source <url>      Official model/release page URL (required when vendor family is not built in)
  --list-missing      Print eligible models that still lack bilingual intros
  --site-data <path>  Path to site-data.json (default: marketing/data/site-data.json)
  --out-dir <path>    Directory for generated .md files (default: marketing/content/models)
  --today <YYYY-MM-DD> Override checkedAt date (default: today UTC)
  --force             Overwrite existing .zh-CN.md / .en.md files
  --help, -h          Show this help`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    printHelp()
    process.exit(0)
  }

  const siteDataPath = path.resolve(repoRoot, parseOption(args, '--site-data', 'marketing/data/site-data.json'))
  const outDir = path.resolve(repoRoot, parseOption(args, '--out-dir', 'marketing/content/models'))
  const today = parseOption(args, '--today', new Date().toISOString().slice(0, 10))
  const sourceUrl = parseOption(args, '--source', null)
  const force = args.includes('--force')
  const data = JSON.parse(fs.readFileSync(siteDataPath, 'utf8'))

  if (args.includes('--list-missing')) {
    const files = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((name) => name.endsWith('.md')) : []
    const status = modelIntroStatus(data, files)
    console.log(`Published: ${status.published.length} | Missing: ${status.missing.length} | Incomplete: ${status.incomplete.length}`)
    for (const entry of status.missing) console.log(`  missing     ${entry.slug} (${entry.label}, ${entry.kind}, ${entry.lifecycle})`)
    for (const entry of status.incomplete) console.log(`  incomplete  ${entry.slug} (${entry.label}, ${entry.kind}, ${entry.lifecycle})`)
    process.exit(0)
  }

  const valueFlags = new Set(['--site-data', '--out-dir', '--today', '--source'])
  const positional = []
  for (let i = 0; i < args.length; i += 1) {
    if (valueFlags.has(args[i])) {
      if (args[i + 1] && !args[i + 1].startsWith('-')) i += 1
      continue
    }
    if (!args[i].startsWith('-')) positional.push(args[i])
  }

  if (positional.length !== 1) {
    printHelp()
    process.exit(1)
  }

  try {
    const result = scaffoldModelFiles(data, positional[0], { outDir, today, force, sourceUrl })
    console.log(`Scaffolded ${result.slug} (${result.canonicalId}):`)
    for (const item of result.created) console.log(`  - ${path.relative(repoRoot, item.filePath)}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
