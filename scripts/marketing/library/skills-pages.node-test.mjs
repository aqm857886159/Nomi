import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { homepageClientJs } from '../client.mjs'
import { shared } from '../content.mjs'
import { downloadUrls } from '../downloads.mjs'
import { loadSiteData } from './data.mjs'
import { renderMarkdown } from './markdown.mjs'
import { loadSkillReferences, renderReferenceSubpage, renderSkillMarkdown } from './skill-references.mjs'
import { CREATOR_STAGES, classifySkillStage, skillStages, totalSiteSkills } from './skill-stages.mjs'
import { renderSkillDetail, renderSkillIndex } from './skills-pages.mjs'
import { skillPageCss } from './styles.mjs'

const titleOf = (html) => /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? ''
const h1TextOf = (html) => (/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '').trim()

const runtimeFacts = Object.freeze({ ...shared, groupQrExpired: false })
const siteData = loadSiteData()

test('技能库按 8 道创作者工序分组，广告排最前，每一道都有东西；只收给助手用的技能，单条提示词在提示词库', () => {
  const stages = skillStages(siteData)
  assert.equal(stages[0].id, 'ad-brief', '广告 / 接活必须排在最前')
  assert.deepEqual(stages.map((s) => s.id), CREATOR_STAGES.map((s) => s.id))
  assert.ok(stages.every((stage) => stage.items.length), '没有空的工序')
  assert.deepEqual(stages.flatMap((stage) => stage.items.map((item) => item.name)).sort(), siteData.library.filter((item) => item.kind === 'skill').map((item) => item.name).sort())
})

test('无手写名单：往数据里新增一个未知分组的新技能，会自动归入对应工序并让总数加一', () => {
  const synthetic = {
    name: 'custom-night-ad-spot',
    kind: 'skill',
    group: { 'zh-CN': '新品广告', en: 'New Ads' },
    groupId: 'make-an-ad',
    title: { 'zh-CN': '夜间新品广告', en: 'Night launch ad' },
    summary: { 'zh-CN': '拍一条 15 秒夜间新品广告。', en: 'Shoot a 15s night launch ad.' },
    creatorSummary: { 'zh-CN': '拍一条 15 秒夜间新品广告。', en: 'Shoot a 15s night launch ad.' },
    appliesTo: ['video'],
    slots: [],
    license: 'AGPL-3.0-only',
    licenseText: null,
    source: { url: 'https://github.com/aqm857886159/Nomi', author: 'Nomi contributors', revision: '0'.repeat(40), changes: 'Added.' },
    preview: null,
    repositoryPath: 'skills/custom-night-ad-spot',
    nomiTools: [],
    body: '## 步骤\n\n从夜景开场。',
  }
  assert.equal(classifySkillStage(synthetic), 'ad-brief')
  const expanded = { ...siteData, library: [...siteData.library, synthetic] }
  assert.equal(totalSiteSkills(expanded), totalSiteSkills(siteData) + 1)
  const html = renderSkillIndex('zh-CN', runtimeFacts, expanded)
  assert.ok(h1TextOf(html).includes(String(totalSiteSkills(expanded))))
  assert.ok(titleOf(html).includes(String(totalSiteSkills(expanded))))
  assert.ok(html.includes('/skills/custom-night-ad-spot'))
})

test('中、英、日三语技能列表与详情页都按真实总数渲染，且中文页已译完大段英文', () => {
  const total = totalSiteSkills(siteData)
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const indexHtml = renderSkillIndex(locale, runtimeFacts, siteData)
    assert.ok(h1TextOf(indexHtml).includes(String(total)), `${locale} H1 必须动态写出总数 ${total}`)
    assert.ok(titleOf(indexHtml).includes(String(total)), `${locale} title 必须动态写出总数 ${total}`)
  }

  const stages = skillStages(siteData)
  const findSkill = (name) => {
    for (const group of stages) {
      const item = group.items.find((entry) => entry.name === name)
      if (item) return { group, item }
    }
    throw new Error(`missing skill ${name}`)
  }

  // 中文长文技能已翻译（不再残留 "A previs here"）
  const previs = findSkill('camera-previs-guide')
  const previsZh = renderSkillDetail('zh-CN', runtimeFacts, siteData, previs.group, previs.item)
  // 「拿这份技能」的剪贴板内容是仓库里的原文，不是页面上读的字。
  assert.doesNotMatch(previsZh.replace(/ data-copy-text="[^"]*"/g, ''), /A previs here/i)
  assert.match(previsZh, /灰模小人|灰模渲染/)
  const previsJa = renderSkillDetail('ja', runtimeFacts, siteData, previs.group, previs.item)
  assert.match(previsJa, /[\p{Script=Hiragana}\p{Script=Katakana}]/u)
  assert.match(previsJa, /MIT/)
})

test('技能附属资料在页内阅读、共用 noindex 小页、正文互引改写、去掉 GitHub 源码跳链、列表 6 卡折叠', () => {
  const stages = skillStages(siteData)
  const findSkill = (name) => {
    for (const group of stages) {
      const item = group.items.find((entry) => entry.name === name)
      if (item) return { group, item }
    }
    throw new Error(`missing skill ${name}`)
  }

  // 1) 列表页：大组有「看全部 N 个」按钮，且无脚本时卡片默认全部露出来（不带 data-folded="true"）
  const zhIndex = renderSkillIndex('zh-CN', runtimeFacts, siteData)
  const biggest = Math.max(...stages.map((stage) => stage.items.length))
  assert.match(zhIndex, new RegExp(`data-stage-more[^>]*>看全部 ${biggest} 个</button>`))
  assert.doesNotMatch(zhIndex, /<div class="card-grid"[^>]*data-folded="true"/, '静态 HTML 不折叠，无脚本时全露出来')

  // 2) 多份资料：有「里面的资料」、分组目录、手机下拉、#资料-1 锚点、中文页对英文资料标「英文原文」
  const previs = findSkill('camera-previs-guide')
  const previsRefs = loadSkillReferences('camera-previs-guide')
  assert.ok(previsRefs.length >= 30)
  const previsZh = renderSkillDetail('zh-CN', runtimeFacts, siteData, previs.group, previs.item)
  assert.match(previsZh, /id="skill-refs"/)
  assert.match(previsZh, /里面的资料/)
  assert.match(previsZh, /data-ref-select/)
  assert.match(previsZh, /id="资料-1"/)
  assert.match(previsZh, /英文原文/)
  assert.match(previsZh, /href="\/skills\/camera-previs-guide\/files\/previs\/rulebook"/)
  // 读资料不跳出去；只有「拿走整个文件夹」那一个链接去 GitHub。
  const readable = previsZh.replace(/ data-copy-text="[^"]*"/g, '')
  assert.deepEqual(readable.match(/<a [^>]*github\.com\/aqm857886159\/Nomi\/tree\/main\/skills\/[^>]*>/g)?.map((link) => link.includes('id="skill-folder"')), [true])
  // 原作者署名链接保留
  assert.match(previsZh, /github\.com\//)

  // 3) 只有 1 份资料：不要目录与下拉，直接摊开正文
  const veo = findSkill('veo-prompt-guide')
  const veoRefs = loadSkillReferences('veo-prompt-guide')
  assert.equal(veoRefs.length, 1)
  const veoZh = renderSkillDetail('zh-CN', runtimeFacts, siteData, veo.group, veo.item)
  assert.match(veoZh, /data-ref-single/)
  assert.doesNotMatch(veoZh, /<nav[^>]*class="ref-toc"/)
  assert.doesNotMatch(veoZh, /<select[^>]*data-ref-select/)
  assert.match(veoZh, /英文原文/)

  // 4) 共用小页：带 noindex,follow 与回技能页链接
  const subHtml = renderReferenceSubpage(previs.item, previsRefs[0], previsRefs, runtimeFacts)
  assert.match(subHtml, /<meta name="robots" content="noindex,follow" \/>/)
  assert.match(subHtml, /href="\/skills\/camera-previs-guide"/)

  // 5) 指向不存在文件的链接：去掉 <a> 只留字，并记入缺失清单
  const missing = []
  const rendered = renderSkillMarkdown({
    skillName: 'camera-previs-guide',
    markdown: '读 [规则](references/previs/rulebook.md)、`references/previs/lessons.md` 和 [不存在](references/does-not-exist.md)。',
    refs: previsRefs,
    missingCollector: missing,
  })
  assert.match(rendered.html, /href="\/skills\/camera-previs-guide\/files\/previs\/rulebook"/)
  assert.match(rendered.html, /href="\/skills\/camera-previs-guide\/files\/previs\/lessons"/)
  assert.doesNotMatch(rendered.html, /does-not-exist/)
  assert.match(rendered.html, /不存在/)
  assert.equal(missing.length, 1)
  assert.equal(missing[0].target, 'references/does-not-exist.md')
})

// 随 0.26 露面的「全资产大师」原文拿 80 个等号画线，手机上把页面撑出 530px，上线会被拦下。
test('原文里拿一排等号画的线不当成字写出来；句子里的等号照旧', () => {
  assert.equal(renderMarkdown(`正文\n\n${'='.repeat(80)}\n`).html, '<p>正文</p>\n')
  assert.equal(renderMarkdown('## 一\n\n1 = 1').html, '<h2 id="一">一</h2>\n<p>1 = 1</p>\n')
})

test('只省去正文最前面与页面大标题重复的一级标题；正文里的一级标题与两排等号夹着的标题按二级标题排进目录', () => {
  // 1) 第一行 # 名字（及前面仅带说明引用块的文档主标题）：不重复写出，不进目录
  const leading = renderMarkdown('# 名字\n\n一段正文\n\n## 小节\n\n内容')
  assert.doesNotMatch(leading.html, /名字/)
  assert.deepEqual(leading.toc, [{ id: '小节', text: '小节' }])

  const afterCallout = renderMarkdown('> Nomi 说明：参数以模型为准。\n\n# 名字\n\n一段正文\n\n## 小节\n')
  assert.doesNotMatch(afterCallout.html, /名字/)
  assert.deepEqual(afterCallout.toc, [{ id: '小节', text: '小节' }])

  // 2) 正文中间 # 大节：降成 <h2> 并进入目录
  const midHeading = renderMarkdown('# 名字\n\n开场白\n\n# 大节一\n\n正文\n\n# 大节二\n\n尾声')
  assert.doesNotMatch(midHeading.html, /<h1\b/)
  assert.doesNotMatch(midHeading.html, /名字/)
  assert.match(midHeading.html, /<h2 id="大节一">大节一<\/h2>/)
  assert.match(midHeading.html, /<h2 id="大节二">大节二<\/h2>/)
  assert.deepEqual(midHeading.toc, [
    { id: '大节一', text: '大节一' },
    { id: '大节二', text: '大节二' },
  ])

  // 3) 两排等号夹着的标题（如「全资产大师」的大节）：不丢标题、不把等号写进标题和目录，按 <h2> 排进目录
  const eq = '='.repeat(40)
  const banner = renderMarkdown(`# 全资产大师\n\n> Nomi: 说明。\n\n${eq}\n开场总览\n（副题）\n${eq}\n\n正文\n\n${eq}\nA 类 · 场景资产\n${eq}\n\n细节`)
  assert.doesNotMatch(banner.html, /<h1\b/)
  assert.doesNotMatch(banner.html, /===/)
  assert.match(banner.html, /<h2 id="[^"]+">开场总览[\s\S]*（副题）<\/h2>/)
  assert.match(banner.html, /<h2 id="a-类--场景资产">A 类 · 场景资产<\/h2>/)
  assert.equal(banner.toc.length, 2)
  assert.equal(banner.toc[0].text, '开场总览 （副题）')
  assert.equal(banner.toc[1].text, 'A 类 · 场景资产')

  // 孤立的两排等号夹着标题（前面没有 # 名字）也照常写出，不当成文档主标题吞掉
  const standaloneBanner = renderMarkdown(`${eq}\nB 类 · 角色资产\n${eq}\n\n细节`)
  assert.doesNotMatch(standaloneBanner.html, /===/)
  assert.match(standaloneBanner.html, /<h2 id="b-类--角色资产">B 类 · 角色资产<\/h2>/)
  assert.deepEqual(standaloneBanner.toc, [{ id: 'b-类--角色资产', text: 'B 类 · 角色资产' }])
})

test('目录纯文本还原引号、& 与字面 <标签>，不双重转义也不把 <标签> 当 HTML 注入', () => {
  const md = [
    '# 技能名',
    '',
    '## 三、"戏眼"概念',
    '',
    '## 3. Listening & Reaction Shots',
    '',
    '## 标题里的 <b> 与 `<b>` 字样',
    '',
    "## Director's rule",
  ].join('\n')
  const { toc } = renderMarkdown(md)
  assert.deepEqual(toc.map((e) => e.text), [
    '三、"戏眼"概念',
    '3. Listening & Reaction Shots',
    '标题里的 <b> 与 <b> 字样',
    "Director's rule",
  ])

  const group = skillStages(siteData)[0]
  const synthetic = {
    ...group.items[0],
    name: 'toc-entity-test-skill',
    title: { 'zh-CN': '目录转义测试', en: 'TOC entity test' },
    body: md,
  }
  const html = renderSkillDetail('zh-CN', runtimeFacts, siteData, group, synthetic)
  const tocHtml = /<nav class="toc"[^>]*>[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
  assert.ok(tocHtml, '应当渲染出左侧目录')
  assert.doesNotMatch(tocHtml, /&amp;(?:quot|amp|lt|gt|#39);/, '目录里不能出现双重转义实体')
  assert.doesNotMatch(tocHtml, /<b>/, '标题里写的 <b> 在目录里不能变成真实 HTML 标签')
  assert.ok(tocHtml.includes('三、"戏眼"概念'))
  assert.ok(tocHtml.includes('3. Listening &amp; Reaction Shots'))
  assert.ok(tocHtml.includes('标题里的 &lt;b&gt; 与 &lt;b&gt; 字样'))
})

test('长目录在桌面端独立滚动且滚动正文时把当前小节带回目录可视区；短目录不滚、手机端样式不变', () => {
  const css = skillPageCss()
  assert.match(css, /\.toc\s*\{[^}]*overscroll-behavior:\s*contain/)
  assert.match(css, /@media\s*\(max-width:\s*960px\)[\s\S]*\.toc\s*\{[^}]*position:\s*static;\s*max-height:\s*none/)

  // 在 node:vm 里跑真实下发的 homepageClientJs，验证长目录滚动追踪与短目录不滚
  const runScrollSpy = ({ tocScrollHeight, tocClientHeight, activeHeadingIndex }) => {
    const scrollListeners = []
    const tocTop = 88
    const toc = {
      scrollHeight: tocScrollHeight,
      clientHeight: tocClientHeight,
      scrollTop: 0,
      getBoundingClientRect: () => ({ top: tocTop, bottom: tocTop + tocClientHeight }),
    }
    const items = Array.from({ length: 20 }, (_, i) => {
      const classes = new Set()
      const attrs = new Map()
      const id = `sec-${i}`
      const link = {
        getAttribute: (name) => (name === 'href' ? `#${id}` : attrs.get(name) ?? null),
        setAttribute: (name, value) => attrs.set(name, String(value)),
        removeAttribute: (name) => attrs.delete(name),
        classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) },
        getBoundingClientRect: () => {
          const itemTop = tocTop + 40 + i * 60 - toc.scrollTop
          return { top: itemTop, bottom: itemTop + 36 }
        },
      }
      const heading = {
        id,
        getBoundingClientRect: () => ({ top: (i - activeHeadingIndex) * 400 + 80 }),
      }
      return { id, link, heading }
    })
    toc.querySelectorAll = (sel) => (sel.includes('href^="#"') ? items.map((x) => x.link) : [])
    const byId = new Map(items.map((x) => [x.id, x.heading]))
    const doc = {
      documentElement: { scrollHeight: 10000 },
      querySelector: (sel) => (sel === '.site-header' ? { getBoundingClientRect: () => ({ height: 64 }) } : null),
      querySelectorAll: (sel) => (sel === 'nav.toc:not(.ref-toc)' ? [toc] : []),
      getElementById: (id) => byId.get(id) ?? null,
      addEventListener: () => {},
    }
    const ctx = {
      document: doc,
      window: { innerHeight: 900, scrollY: 4000, addEventListener: (ev, fn) => { if (ev === 'scroll') scrollListeners.push(fn) }, requestAnimationFrame: (fn) => fn() },
      navigator: { platform: 'MacIntel', userAgent: '' },
      location: { href: 'https://nomi.test/skills/drama-asset-master', pathname: '/skills/drama-asset-master', search: '', hash: '' },
      history: { replaceState: () => {} },
      URL,
      URLSearchParams,
      addEventListener: (ev, fn) => { if (ev === 'scroll') scrollListeners.push(fn) },
      requestAnimationFrame: (fn) => fn(),
      innerHeight: 900,
      scrollY: 4000,
    }
    vm.runInNewContext(homepageClientJs(downloadUrls, { home: false }), ctx)
    for (const fn of scrollListeners) fn()
    return { toc, items }
  }

  const longRes = runScrollSpy({ tocScrollHeight: 1400, tocClientHeight: 700, activeHeadingIndex: 15 })
  assert.ok(longRes.items[15].link.classList.contains('is-active'), '当前读到的第 15 节必须高亮')
  assert.equal(longRes.items[15].link.getAttribute('aria-current'), 'location')
  assert.ok(longRes.toc.scrollTop > 0, '长目录必须自动滚下去让第 15 节进可视区')
  const rect15 = longRes.items[15].link.getBoundingClientRect()
  const tocRect = longRes.toc.getBoundingClientRect()
  assert.ok(rect15.top >= tocRect.top && rect15.bottom <= tocRect.bottom, '第 15 节必须完全落在目录可视区内')

  const shortRes = runScrollSpy({ tocScrollHeight: 320, tocClientHeight: 700, activeHeadingIndex: 2 })
  assert.ok(shortRes.items[2].link.classList.contains('is-active'))
  assert.equal(shortRes.toc.scrollTop, 0, '短目录不出滚动条也不产生 scrollTop')
})
