import assert from 'node:assert/strict'
import test from 'node:test'
import { shared } from '../content.mjs'
import { loadSiteData } from './data.mjs'
import { renderMarkdown } from './markdown.mjs'
import { loadSkillReferences, renderReferenceSubpage, renderSkillMarkdown } from './skill-references.mjs'
import { CREATOR_STAGES, classifySkillStage, skillStages, totalSiteSkills } from './skill-stages.mjs'
import { renderSkillDetail, renderSkillIndex } from './skills-pages.mjs'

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
  assert.doesNotMatch(previsZh, /A previs here/i)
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
  assert.doesNotMatch(previsZh, /github\.com\/aqm857886159\/Nomi\/tree\/main\/skills\//)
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
