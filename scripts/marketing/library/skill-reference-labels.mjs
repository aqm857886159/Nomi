// 技能附属资料目录的人话分组名（中 / 英 / 日），以及少数无标题纯文本模板的标题。
// 新增技能目录若不在此表，folderGroupLabel 会按路径自动转成人话，不暴露生硬目录路径。

export const TEMPLATE_TITLES = Object.freeze({
  'references/gif-image-prompt-template.txt': '3D 盲盒手办表情静帧提示词模板',
  'references/gif-video-prompt-template.txt': '3D 盲盒手办表情动画提示词模板',
})

const FOLDER_LABELS = Object.freeze({
  references: { 'zh-CN': '主要参考', en: 'Core references', ja: '基本ガイド' },
  assets: { 'zh-CN': '模板与自检表', en: 'Templates & checklists', ja: 'テンプレート集' },
  'references/zh': { 'zh-CN': '中文细则', en: 'Chinese reference guides', ja: '中国語ガイド' },
  'references/catalog': { 'zh-CN': '器材与镜头目录', en: 'Camera & lens catalog', ja: '機材・レンズ一覧' },
  'references/docs': { 'zh-CN': '设计说明与手册', en: 'Design guides', ja: '設計ガイド' },
  'references/docs/why': { 'zh-CN': '原理与取舍', en: 'Why & rationale', ja: '設計の考え方' },
  'references/previs': { 'zh-CN': '预演规则与检查', en: 'Previs rules & QA', ja: 'プリビズ規約' },
  'references/director_styles': { 'zh-CN': '导演风格库', en: 'Director styles', ja: '監督スタイル集' },
  'references/dramake': { 'zh-CN': '短剧总览与实测', en: 'Drama overview & notes', ja: '短編ドラマ概要' },
  'references/dramake/references': { 'zh-CN': '剧本与制作规范', en: 'Script & production specs', ja: '脚本・制作ガイド' },
  'references/dramake/subskills': { 'zh-CN': '分环节子流程', en: 'Stage sub-workflows', ja: '工程別ワークフロー' },
  'references/master': { 'zh-CN': '总控手册与词典', en: 'Master handbook & glossaries', ja: '総合マニュアル' },
  'references/master/style-bible': { 'zh-CN': '画风圣经', en: 'Style bible', ja: 'スタイル集' },
  'references/engines/sd-asset-engine': { 'zh-CN': '资产引擎', en: 'Asset engine', ja: 'アセット設計' },
  'references/engines/sd-combat-engine': { 'zh-CN': '打斗动作引擎', en: 'Combat choreography engine', ja: 'アクション設計' },
  'references/engines/sd-decision-engine': { 'zh-CN': '决策调度引擎', en: 'Decision engine', ja: '進行判断ガイド' },
  'references/engines/sd-feed-engine': { 'zh-CN': '喂图与参考引擎', en: 'Reference feed engine', ja: '参照素材ガイド' },
  'references/engines/sd-qc-engine': { 'zh-CN': '质检纠错引擎', en: 'QC & repair engine', ja: '品質チェック' },
  'references/engines/sd-real-engine': { 'zh-CN': '真人实拍质感引擎', en: 'Live-action realism engine', ja: '実写ルック設計' },
  'references/engines/sd-recon-engine': { 'zh-CN': '拆解侦察引擎', en: 'Recon & breakdown engine', ja: '構成リサーチ' },
  'references/engines/sd-script-engine': { 'zh-CN': '漫剧剧本引擎', en: 'Script engine', ja: '脚本設計ガイド' },
  'references/engines/sd-storyboard-engine': { 'zh-CN': '漫剧分镜引擎', en: 'Storyboard engine', ja: 'コンテ設計ガイド' },
  'references/engines/sd-xuanhuan-engine': { 'zh-CN': '玄幻特效引擎', en: 'Xuanhuan VFX engine', ja: 'ファンタジー演出' },
  'references/assets/character-asset': { 'zh-CN': '角色资产设计', en: 'Character assets', ja: 'キャラクター設計' },
  'references/assets/prop-asset': { 'zh-CN': '道具资产设计', en: 'Prop assets', ja: 'プロップ設計' },
  'references/assets/scene-asset': { 'zh-CN': '场景资产设计', en: 'Scene assets', ja: 'シーン背景設計' },
  'references/examples': { 'zh-CN': '完整示例', en: 'Worked examples', ja: '実例サンプル' },
  'references/examples/cinematic-fcml': { 'zh-CN': '电影级 FCML 示例', en: 'Cinematic FCML examples', ja: '映画FCMLサンプル' },
  'references/experimental/guofeng-visual-director': { 'zh-CN': '国风视觉导演', en: 'Guofeng visual director', ja: '中華テイスト演出' },
  'references/experimental/hard-sci-fi-visual-director': { 'zh-CN': '硬科幻视觉导演', en: 'Hard sci-fi visual director', ja: 'ハードSF演出' },
  'references/experimental/whitebox-previs-executor': { 'zh-CN': '白模预演执行', en: 'Whitebox previs executor', ja: '白箱プリビズ実行' },
  'references/genre-visual-language/cyberpunk-design': { 'zh-CN': '赛博朋克视觉语言', en: 'Cyberpunk visual design', ja: 'サイバーパンク表現' },
  'references/genre-visual-language/epic-design': { 'zh-CN': '史诗大片视觉语言', en: 'Epic visual design', ja: '大作・叙事詩表現' },
  'references/genre-visual-language/fantasy-design': { 'zh-CN': '奇幻视觉语言', en: 'Fantasy visual design', ja: 'ファンタジー表現' },
  'references/genre-visual-language/horror-design': { 'zh-CN': '恐怖悬疑视觉语言', en: 'Horror visual design', ja: 'ホラー表現' },
  'references/genre-visual-language/noir-design': { 'zh-CN': '黑色电影视觉语言', en: 'Film noir visual design', ja: 'フィルムノワール表現' },
  'references/genre-visual-language/romance-design': { 'zh-CN': '浪漫爱情视觉语言', en: 'Romance visual design', ja: 'ロマンス表現' },
  'references/genre-visual-language/war-design': { 'zh-CN': '战争片视觉语言', en: 'War film visual design', ja: '戦争映画の表現' },
  'references/genre-visual-language/wuxia-design': { 'zh-CN': '武侠视觉语言', en: 'Wuxia visual design', ja: '武侠アクション表現' },
  'references/portrait-aesthetics/female-image-aesthetics': { 'zh-CN': '人像与妆造美学', en: 'Portrait & styling aesthetics', ja: 'ポートレート美学' },
  'references/production-and-research/ai-short-drama-production': { 'zh-CN': 'AI 短剧制片流程', en: 'AI short drama production', ja: 'AI短編ドラマ制作' },
  'references/production-and-research/d-data-analysis-semantic-layer': { 'zh-CN': '数据分析语义层', en: 'Data analysis semantic layer', ja: 'データ分析ガイド' },
  'references/production-and-research/d-official-market-analysis': { 'zh-CN': '市场与竞品调研', en: 'Market analysis', ja: '市場リサーチ手法' },
  'references/production-and-research/produce-ai-video': { 'zh-CN': 'AI 视频制片交付', en: 'AI video production', ja: 'AI動画制作フロー' },
  'references/production-and-research/web-design-director': { 'zh-CN': '网页视觉导演', en: 'Web design director', ja: 'Webデザイン演出' },
  'references/story-and-directing/ai-storyboard-director': { 'zh-CN': '分镜导演规范', en: 'Storyboard director', ja: '絵コンテ演出ガイド' },
  'references/story-and-directing/director-agent': { 'zh-CN': '导演总控手册', en: 'Director agent', ja: '監督エージェント指針' },
  'references/zyz-script-to-shootable': { 'zh-CN': '总览说明', en: 'Overview', ja: 'ワークフロー概要' },
  'references/zyz-script-to-shootable/references': { 'zh-CN': '分镜拆解细则', en: 'Shot breakdown guides', ja: 'カット分解ガイド' },
})

const WORD_CAPITALIZE = (segment) => segment
  .replace(/[-_]+/g, ' ')
  .replace(/\b\w/g, (ch) => ch.toUpperCase())
  .trim()

export function folderGroupLabel(dir, locale) {
  const known = FOLDER_LABELS[dir]
  if (known) return known[locale] ?? known['zh-CN']
  const leaf = String(dir).split('/').filter(Boolean).pop() ?? 'references'
  const readable = WORD_CAPITALIZE(leaf)
  if (locale === 'ja') return `${readable} ガイド`
  return readable
}
