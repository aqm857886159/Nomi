import assert from 'node:assert/strict'
import test from 'node:test'
import { shared } from '../content.mjs'
import { loadSiteData } from './data.mjs'
import { renderCollection, renderEffectGroup } from './prompts-pages.mjs'
import { CREATOR_STAGES, classifySkillStage, skillStages, totalSiteSkills } from './skill-stages.mjs'
import { renderSkillDetail, renderSkillIndex } from './skills-pages.mjs'

const titleOf = (html) => /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? ''
const h1TextOf = (html) => (/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '').trim()

const runtimeFacts = Object.freeze({ ...shared, groupQrExpired: false })
const siteData = loadSiteData()

test('技能库按 8 道创作者工序分组，广告排最前，且从 site-data 全部导出不漏掉 effect 技能', () => {
  const stages = skillStages(siteData)
  assert.equal(stages[0].id, 'ad-brief', '广告 / 接活必须排在最前')
  assert.deepEqual(stages.map((s) => s.id), CREATOR_STAGES.map((s) => s.id))
  assert.equal(totalSiteSkills(siteData), siteData.library.length, '所有已发布技能（含 skill 与 effect）全部上站，不按 kind 截断')
  assert.ok(totalSiteSkills(siteData) >= 140, `期望全部已发布技能上站，实际仅 ${totalSiteSkills(siteData)} 个`)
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

test('中、英、日三语技能列表与详情页都按真实总数渲染，且中文页已译完大段英文并保留英文提示词原文与中文说明', () => {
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

  // 英文提示词配方：保留英文原文，上方带中文说明，并可复制
  const ad = findSkill('curated-3pm-crash-lit-desk')
  const adZh = renderSkillDetail('zh-CN', runtimeFacts, siteData, ad.group, ad.item)
  assert.match(adZh, /中文说明：/)
  assert.match(adZh, /Vertical top-down transformation ad\./)
  assert.match(adZh, /data-copy="recipe-text"/)
  assert.match(adZh, /CC-BY-4\.0/)
  assert.match(adZh, /LichAmnesia/)

  // 中文提示词页（运镜 + 开源合集）：每条英文提示词上方都有中文说明且保留英文原文
  const cameraGroup = {
    id: 'camera',
    label: { 'zh-CN': '运镜', en: 'Camera' },
    items: siteData.library.filter((entry) => entry.kind === 'effect' && entry.groupId === 'camera'),
  }
  const cameraZh = renderEffectGroup('zh-CN', runtimeFacts, siteData, cameraGroup)
  assert.match(cameraZh, /class="effect-summary">用无人空镜缓慢平移并停顿/)
  assert.match(cameraZh, /Slow drift across an empty/)

  const evolink = siteData.collections.find((c) => c.id === 'evolink-gpt-image-2')
  const collectionZh = renderCollection('zh-CN', runtimeFacts, evolink)
  assert.match(collectionZh, /电商主图：微缩景观护肤品广告/)
  assert.match(collectionZh, /class="prompt-explain"/)
  assert.match(collectionZh, /hyper-realistic miniature diorama/)
})
