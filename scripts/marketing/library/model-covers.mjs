// 模型库卡片的封面。只放「这个模型给 Nomi 自己真出过的画面」：项目文件里记着是哪个模型出的才算。
// 同行的图、官方演示、上传的参考图都不算。没有的模型卡上只有字，不拿别的模型的图顶。
const cover = (slug, alt) => ({ src: `/assets/library/model-${slug}.webp`, alt })

export const MODEL_COVERS = {
  'gpt-image-2': cover('gpt-image-2', {
    'zh-CN': '「知时」牙膏、蛋壳闹钟和半熟蛋摆在木桌上',
    en: 'A tube of Zhishi toothpaste, an eggshell alarm clock and a soft-boiled egg on a wooden table',
    ja: '木のテーブルに置かれた「知时」の歯磨き粉、卵の殻の目覚まし時計、半熟卵',
  }),
  'minimax-h3': cover('minimax-h3', {
    'zh-CN': '黏土风格的年轻人头顶蛋壳，张开双手扑过来',
    en: 'A clay-style young man with an eggshell on his head leaping forward, hands spread',
    ja: '頭に卵の殻をのせた粘土風の青年が両手を広げて飛びかかる',
  }),
  'seedance-2-0': cover('seedance-2-0', {
    'zh-CN': '牙刷上堆着一团泡沫，后面立着「知时」牙膏',
    en: 'A mound of foam on a toothbrush with a tube of Zhishi toothpaste behind it',
    ja: '歯ブラシに盛られた泡と、その後ろに立つ「知时」の歯磨き粉',
  }),
}
