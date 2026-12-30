// GitHub 首页首屏的字。结构只有一份（build.mjs），这里只放每种语言说什么。
// 换行都断在半句上：手机一行放得下的才写成一行，放不下的地方用不断行的空格把后半句整个挪下去。
// 标语、「先看片子」和片子说明跟官网新首页同一句，改就两边一起改。
// 图下面那个价钱是把随包片子（resources/first-film/）生成一遍要花的，不含重拍：
// 产品图 $0.053444（供应商结算）+ 三段画面各 $0.090756（Seedance 2.0 mini，480p，5 秒 × $0.0181512）= $0.325712，
// 人民币按 sendCostFormat.ts 的参考汇率 6.712 折。换了随包的画面，模型、清晰度或秒数不一样就重加一遍。

export const readmeWords = {
  en: {
    file: 'README.md',
    language: 'English',
    installHeading: 'Install guide',
    title: 'Out to be the most badass canvas in AI advertising.',
    lede: 'Nomi is a desktop app for AI video ads:<br>product photo in, finished ad out.<br>Free and open source. Pay&nbsp;only&nbsp;for&nbsp;the&nbsp;models&nbsp;you&nbsp;use.',
    download: { mac: 'Download for Mac', windows: 'Download for Windows' },
    otherDownloads: (intel, section) => `<a href="${intel}">Intel Mac</a> · <a href="${section}">Install guide</a>`,
    heroAlt: 'Inside Nomi: one product photo of a hand cream on the canvas, three shots made from it, then the finished vertical ad playing above the timeline.',
    heroCaption: (film) => `One product photo, one 14-second vertical ad. One product photo and three shots cost about $0.33 per pass at 480p; assistant chat is extra.<br>The project is there the first time you open Nomi. <a href="${film}">Watch&nbsp;the&nbsp;Nomi&nbsp;film&nbsp;(90s)</a>`,
    filmsHeading: 'Watch the films first.',
    filmsLede: 'Click any picture. Ninety seconds each: how it was made, then the finished ad.',
    films: { ember: 'Perfume', apex: 'Sports car', tempo: 'Watch', roast: 'Coffee', river: 'Lantern festival', kite: 'Film festival' },
    filmsNote: 'The films show the real Nomi interface. Projects, assets, some assistant replies and the cost figures were prepared in advance, and waiting time is cut; the pictures include 3D rendering, compositing and AI generation. Actual features and prices depend on your version and the models you use.',
    table: {
      head: ['System', 'Build', 'Download'],
      rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    },
  },
  zh: {
    file: 'README.zh-CN.md',
    language: '简体中文',
    installHeading: '安装说明',
    title: '成为 AI 广告界<br>最牛逼的画布。',
    lede: 'Nomi 是做 AI 广告片的桌面软件：<br>产品图进去，成片出来。<br>免费开源，模型用多少付多少。',
    download: { mac: '下载 Mac 版', windows: '下载 Windows 版' },
    otherDownloads: (intel, section) => `<a href="${intel}">Intel 芯片的 Mac</a> · <a href="${section}">安装说明</a>`,
    heroAlt: 'Nomi 里的真界面：画布上一张护手霜产品图，照它拍出三段画面，再到剪辑页放成片。',
    heroCaption: (film) => `一张护手霜的产品图，做成 14 秒的竖屏广告。一张产品图加三段画面，生成一遍约 2.2 元（480p），和助手聊天另算。<br>装好 Nomi 第一次打开，这份项目就在里面。<a href="${film}">看&nbsp;Nomi&nbsp;的&nbsp;90&nbsp;秒宣传片</a>`,
    filmsHeading: '先看片子。',
    filmsLede: '点一张就放。每条 90 秒：前面看怎么做的，后面看成片。',
    films: { ember: '香水', apex: '跑车', tempo: '手表', roast: '咖啡', river: '灯会', kite: '电影节' },
    filmsNote: '片子用 Nomi 的真界面演示。项目、素材、部分助手回复和花费数字是提前备好的，等待时间剪掉了；画面里有三维渲染、后期合成和 AI 生成。实际功能和价格以你用的版本和模型为准。',
    table: {
      head: ['系统', '版本', '下载'],
      rows: { macArm64: ['macOS', 'Apple 芯片（`arm64`）'], macX64: ['macOS', 'Intel（`x64`）'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    },
  },
}

/** 还没换成新首屏的几种语言，只在语言那一行里露个名字。 */
export const otherLanguages = [
  ['docs/readme/README.ja.md', '日本語'], ['docs/readme/README.ko.md', '한국어'], ['docs/readme/README.es.md', 'Español'], ['docs/readme/README.fr.md', 'Français'],
  ['docs/readme/README.de.md', 'Deutsch'], ['docs/readme/README.pt-BR.md', 'Português'], ['docs/readme/README.tr.md', 'Türkçe'],
]
