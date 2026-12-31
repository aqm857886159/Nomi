// GitHub 首页首屏的字。结构只有一份（build.mjs），这里只放每种语言说什么。
// 换行都断在半句上：放不下的地方，英文用不断行的空格、中文用 keep() 把后半句整个挪下去。
// 封面、护手霜那一条和片子格子里的字压在图上，改字要重出图。封面上「只重拍那一镜」在真软件里走过：重出一镜，片子里换掉的只有那一镜。
// 护手霜底下那个价钱是把随包片子（resources/first-film/）生成一遍要花的，不含重拍：
//   产品图 $0.053444（供应商结算）+ 三段画面各 $0.090756（Seedance 2.0 mini，480p，5 秒 × $0.0181512）= $0.325712，
//   人民币按 sendCostFormat.ts 的参考汇率 6.712 折。换了随包的画面，模型、清晰度或秒数不一样就重加一遍。

/** 这几个字之间不许换行。只给正文用：标题里放了看不见的字符，别人就搜不到、也复制不对。 */
const keep = (text) => [...text].map((char) => (char === ' ' ? '&nbsp;' : char)).join('&#8288;')

export const readmeWords = {
  en: {
    file: 'README.md',
    language: 'English',
    installHeading: 'Install guide',
    title: 'One&nbsp;product&nbsp;photo. One&nbsp;finished&nbsp;ad.',
    lede: 'Make the shots on a canvas and cut them on a timeline, in&nbsp;one&nbsp;app.<br>No subscription. Pay&nbsp;only&nbsp;for&nbsp;the&nbsp;models&nbsp;you&nbsp;use.<br>Free and open source. Your films are saved on&nbsp;your&nbsp;own&nbsp;computer.',
    download: { mac: 'Download for Mac', windows: 'Download for Windows' },
    links: ({ promo, intel, section }) => `<a href="${promo}">Watch&nbsp;the&nbsp;Nomi&nbsp;film</a> · <a href="${intel}">Intel&nbsp;Mac</a> · <a href="${section}">Install&nbsp;guide</a>`,
    coverAlt: 'Client wants a change? Redo just that shot. A perfume ad above its timeline: in shot 3 the same bottle moves from a glacier to a volcano.',
    films: { tempo: 'Watch', apex: 'Sports car', roast: 'Coffee', ember: 'Perfume' },
    // 点开讲的就是怎么拿一张产品图拍出前后一致的几镜。
    adGuide: 'https://nomiaqm.com/en/docs/guides/consistent-product-character',
    adAlt: 'One product photo of a hand cream, three shots made from it, and the finished vertical ad with its captions.',
    adPrice: 'One product photo and three shots: about&nbsp;$0.33&nbsp;a&nbsp;pass&nbsp;at&nbsp;480p.',
    table: {
      head: ['System', 'Build', 'Download'],
      rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    },
  },
  zh: {
    file: 'README.zh-CN.md',
    language: '简体中文',
    installHeading: '安装说明',
    title: '一张产品图，<br>出一条广告片。',
    lede: `画布上出画面，时间轴上剪成片，${keep('在同一个软件里。')}<br>不用订阅，模型用多少付多少。<br>免费、开源，片子存在你自己的电脑上。`,
    download: { mac: '下载 Mac 版', windows: '下载 Windows 版' },
    links: ({ promo, intel, section }) => `<a href="${promo}">看&nbsp;Nomi&nbsp;宣传片</a> · <a href="${intel}">Intel&nbsp;芯片的&nbsp;Mac</a> · <a href="${section}">安装说明</a>`,
    coverAlt: '客户要改？只重拍那一镜。一条香水广告片和它的时间轴：第 3 镜还是同一瓶香水，背景从冰川换成了火山。',
    films: { tempo: '手表', apex: '跑车', roast: '咖啡', ember: '香水' },
    adGuide: 'https://nomiaqm.com/docs/guides/consistent-product-character',
    adAlt: '一张护手霜产品图，照它拍出的三段画面，和配好字幕的竖版成片。',
    adPrice: `一张产品图加三段画面，${keep('生成一遍约 2.2 元（480p）')}`,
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
