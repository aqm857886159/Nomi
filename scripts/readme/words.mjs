// GitHub 首页首屏的字。结构只有一份（build.mjs），这里只放每种语言说什么。
// 换行都断在半句上：放不下的地方，英文用不断行的空格、中文用 keep() 把后半句整个挪下去。
// 片子说明跟官网新首页同一句，改就两边一起改。
// 封面和片子格子里的字压在图上，改字要重出图。封面上「只重拍那一镜」在真软件里走过：重出一镜，片子里换掉的只有那一镜。

/** 这几个字之间不许换行。只给正文用：标题里放了看不见的字符，别人就搜不到、也复制不对。 */
const keep = (text) => [...text].join('&#8288;')

export const readmeWords = {
  en: {
    file: 'README.md',
    language: 'English',
    installHeading: 'Install guide',
    title: 'One&nbsp;product&nbsp;photo. One&nbsp;finished&nbsp;ad.',
    lede: 'Make the shots on a canvas and cut them on a timeline, in&nbsp;one&nbsp;app.<br>No subscription. Pay&nbsp;only&nbsp;for&nbsp;the&nbsp;models&nbsp;you&nbsp;use.<br>Free and open source. Your films are saved on&nbsp;your&nbsp;own&nbsp;computer.',
    download: { mac: 'Download for Mac', windows: 'Download for Windows' },
    links: ({ promo, intel, section }) => `<a href="${promo}">Watch&nbsp;the&nbsp;Nomi&nbsp;film</a> · <a href="${intel}">Intel&nbsp;Mac</a> · <a href="${section}">Install&nbsp;guide</a>`,
    coverAlt: 'Client wants a change? Redo just that shot. A starship ad above its timeline: shot 3 switches from blue engines to golden exhaust.',
    films: { ember: 'Perfume', apex: 'Sports car', tempo: 'Watch', roast: 'Coffee' },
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
    title: '一张产品图，<br>出一条广告片。',
    lede: `画布上出画面，时间轴上剪成片，${keep('在同一个软件里。')}<br>不用订阅，模型用多少付多少。<br>免费、开源，片子存在你自己的电脑上。`,
    download: { mac: '下载 Mac 版', windows: '下载 Windows 版' },
    links: ({ promo, intel, section }) => `<a href="${promo}">看&nbsp;Nomi&nbsp;宣传片</a> · <a href="${intel}">Intel&nbsp;芯片的&nbsp;Mac</a> · <a href="${section}">安装说明</a>`,
    coverAlt: '客户要改？只重拍那一镜。一条星舰广告片和它的时间轴：第 3 镜从蓝色引擎换成了金色喷火。',
    films: { ember: '香水', apex: '跑车', tempo: '手表', roast: '咖啡' },
    filmsNote: `片子用 Nomi 的真界面演示。项目、素材、部分助手回复和花费数字是提前备好的，等待时间剪掉了；画面里有三维渲染、后期合成和 AI 生成。实际功能和价格以你用的版本和${keep('模型为准。')}`,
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
