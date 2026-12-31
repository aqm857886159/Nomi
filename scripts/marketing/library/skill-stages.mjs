// 官网技能库的创作者工序分组（8 组，广告排最前）。
// 只按技能自身的元数据字段（groupId / name / title / summary）归类，不另写技能名单：
// 以后仓库 skills/ 新增技能，导出进 site-data.json 后会自动落入对应工序并在官网出现。

export const CREATOR_STAGES = Object.freeze([
  {
    id: 'ad-brief',
    label: { 'zh-CN': '接活', en: 'Client ads & briefs', ja: '広告・案件受注' },
    intro: {
      'zh-CN': '商业广告、带货短片与品牌宣传片：先拿这一组开拍。',
      en: 'Commercial ads, product spots and brand promos — start here for client briefs.',
      ja: '商業広告、商品プロモ、ブランド映像の定番レシピと進行ガイド。',
    },
  },
  {
    id: 'script',
    label: { 'zh-CN': '剧本', en: 'Script & story', ja: '脚本・構成' },
    intro: {
      'zh-CN': '从一句话点子到能开拍的剧本、对白与短剧节奏。',
      en: 'Turn a rough idea or novel into a shootable script, dialogue and pacing.',
      ja: 'アイデア出しから構成、セリフ、ショートドラマの脚本づくりまで。',
    },
  },
  {
    id: 'storyboard',
    label: { 'zh-CN': '分镜', en: 'Storyboarding', ja: '絵コンテ・設計' },
    intro: {
      'zh-CN': '把文字拆成镜号、景别、机位、走位和 3D 预演。',
      en: 'Break scripts into shot lists, framing, staging and 3D camera previs.',
      ja: '脚本をカット割り、構図、立ち位置、3Dカメラプレビズに落とし込む。',
    },
  },
  {
    id: 'look-dev',
    label: { 'zh-CN': '定样', en: 'Look & consistency', ja: 'キャラ・世界観' },
    intro: {
      'zh-CN': '先把人物、服装、道具、场景和质感定死，后面镜头才不走样。',
      en: 'Lock character turnarounds, outfits, sets and natural texture before generating shots.',
      ja: '人物の三面図、衣装、背景、質感を先に固めてカット間のブレを防ぐ。',
    },
  },
  {
    id: 'shoot',
    label: { 'zh-CN': '出镜头', en: 'Shooting & prompts', ja: 'カット生成・撮影' },
    intro: {
      'zh-CN': '运镜、构图、表演动作，以及各家视频与图片模型的官方写法。',
      en: 'Camera moves, framing, acting cues and official prompting guides for each model.',
      ja: 'カメラワーク、構図、演技の指示、各動画・画像モデルの公式プロンプト指針。',
    },
  },
  {
    id: 'review-edit',
    label: { 'zh-CN': '挑和改', en: 'Review & refine', ja: '見直し・修正' },
    intro: {
      'zh-CN': '花钱出片前查剧本、审参考图，以及扩图与旧图重绘。',
      en: 'Check scripts and keyframes before spending, plus outpainting and image restoration.',
      ja: '生成前の脚本・キーフレーム確認や、画像の拡張・描き直しに。',
    },
  },
  {
    id: 'edit-sound',
    label: { 'zh-CN': '剪和声音', en: 'Edit & sound', ja: '編集・音響' },
    intro: {
      'zh-CN': '转场衔接、蒙太奇剪辑节奏与环境音、音效、配乐设计。',
      en: 'Transitions, montage pacing, beat-edit kits and sound design.',
      ja: 'トランジション、モンタージュのリズム設計、効果音やBGMの構成。',
    },
  },
  {
    id: 'deliver',
    label: { 'zh-CN': '给人看并交片', en: 'Present & deliver', ja: '仕上げ・納品' },
    intro: {
      'zh-CN': '整条片的工业化交付质检，以及把你的方法打包成可复用技能。',
      en: 'End-to-end production QA and packaging your own workflow as a reusable skill.',
      ja: '完成映像の仕上げチェックや、自分の制作手順を再利用可能なスキルにまとめる。',
    },
  },
])

const LOOK_DEV_GROUPS = new Set(['character', 'scene', 'character-and-scene', 'natural-texture'])
const AD_GROUPS = new Set(['make-an-ad', 'advertising'])

/**
 * 纯函数：按技能自身字段（groupId / name / title / summary）决定归属哪一道创作者工序。
 * 规则优先覆盖具体工序（审查/广告/交付/剪辑声音/定样/分镜/剧本），其余归入出镜头，永不因新增分组报错或丢条目。
 */
export function classifySkillStage(item) {
  const groupId = String(item.groupId ?? '')
  const identity = `${item.name ?? ''} ${item.title?.['zh-CN'] ?? ''} ${item.title?.en ?? ''}`
  const detail = `${identity} ${item.summary?.['zh-CN'] ?? ''} ${item.summary?.en ?? ''}`

  if (groupId === 'editing' || /\b(?:review|pre-shoot-check)\b|审查|自查|扩图|重绘/i.test(identity)) {
    return 'review-edit'
  }
  if (AD_GROUPS.has(groupId)) {
    return 'ad-brief'
  }
  if (/\b(?:skill-author|deliver|delivery|export|handoff|industrial-suite|suite)\b|写技能|工业化套件|成片质检|交付/i.test(detail)) {
    return 'deliver'
  }
  if (/\b(?:sound|audio|transition|transitions|montage|dissolve|flash-white|cut-to-black|match-cut|beat-edit|editing-style)\b|声音|转场|蒙太奇|剪辑/i.test(identity)) {
    return 'edit-sound'
  }
  if (LOOK_DEV_GROUPS.has(groupId) || /\b(?:fixation|art-design|consistency|guzhuang|asset-master|turnaround|look-dev)\b|定妆|服化道|一致性|古装|全资产/i.test(identity)) {
    return 'look-dev'
  }
  if (groupId === 'storyboard' || /\b(?:storyboard|previs|3dbox|staging|cinematography|shot-translation|open-film)\b|分镜|预演|调度|镜头语言|镜头意图|影视技能/i.test(identity)) {
    return 'storyboard'
  }
  if (groupId === 'writing' || /\b(?:writer|script|creation-edit|workbench-creation|drama-short)\b|剧本|文稿|编剧|对白|短剧/i.test(identity)) {
    return 'script'
  }
  return 'shoot'
}

/**
 * 官网技能库全部公开技能按 8 道创作者工序分组（含全部 skill 与 effect，不再按 kind 筛掉一半）。
 * 同组内先排完整方法论技能（kind === 'skill'），再排单镜配方（kind === 'effect'），各自按目录名稳定排序。
 */
export function skillStages(data) {
  const buckets = new Map(CREATOR_STAGES.map((stage) => [stage.id, []]))
  const items = [...(data.library ?? [])].sort((left, right) => {
    const kindRank = (entry) => (entry.kind === 'skill' ? 0 : 1)
    return kindRank(left) - kindRank(right) || left.name.localeCompare(right.name)
  })
  for (const item of items) {
    buckets.get(classifySkillStage(item)).push(item)
  }
  return CREATOR_STAGES
    .map((stage) => ({ ...stage, items: buckets.get(stage.id) }))
    .filter((stage) => stage.items.length > 0)
}

/** 官网公开技能总数（与 skillStages 一致，从数据算出，不写死）。 */
export function totalSiteSkills(data) {
  return skillStages(data).reduce((sum, stage) => sum + stage.items.length, 0)
}
