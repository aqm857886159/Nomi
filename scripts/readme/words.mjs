// GitHub 首页首屏的字。结构只有一份（build.mjs），这里只放每种语言说什么。
// 标语、小字、「先看片子」和片子说明都是官网新首页的原句，改就两边一起改。

export const readmeWords = {
  en: {
    file: 'README.md',
    language: 'English',
    downloadHeading: 'Download',
    title: 'Out to be the most badass canvas in AI advertising.',
    lede: 'Product photo in, finished ad out.<br>Free and open source. Pay only for the models you use.',
    download: { mac: 'Download for Mac', windows: 'Download for Windows' },
    otherDownloads: (intel, section) => `On an Intel Mac? <a href="${intel}">Use this installer</a> · <a href="${section}">First launch blocked? Read this</a>`,
    heroAlt: 'Inside Nomi: one product photo of a hand cream on the canvas, three shots made from it, then the finished vertical ad playing above the timeline.',
    heroCaption: (film) => `One product photo, one 14-second vertical ad. The project is there the first time you open Nomi. <a href="${film}">Watch the Nomi film (90s)</a>`,
    filmsHeading: 'Watch the films first.',
    filmsLede: 'Click any picture. Ninety seconds each: how it was made, then the finished ad.',
    films: { ember: 'Perfume', apex: 'Sports car', tempo: 'Watch', roast: 'Coffee', river: 'Lantern festival', kite: 'Film festival' },
    filmsNote: 'Filmed with Nomi desktop components and prepared projects, including selected assistant replies and generated assets. Waiting times are condensed. Selected approvals, estimates and export states are illustrative. Features, pricing and processing depend on the software version, provider and settings. The production combines 3D rendering, compositing and AI-assisted imagery.',
    table: {
      head: ['System', 'Build', 'Download'],
      rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    },
  },
  zh: {
    file: 'README.zh-CN.md',
    language: '简体中文',
    downloadHeading: '下载',
    title: '成为 AI 广告界<br>最牛逼的画布。',
    lede: '产品图进去，成片出来。<br>免费开源，模型用多少付多少。',
    download: { mac: '下载 Mac 版', windows: '下载 Windows 版' },
    otherDownloads: (intel, section) => `Intel 芯片的 Mac <a href="${intel}">下这个</a> · <a href="${section}">下载慢、第一次打不开，看这里</a>`,
    heroAlt: 'Nomi 里的真界面：画布上一张护手霜产品图，照它拍出三段画面，再到剪辑页放成片。',
    heroCaption: (film) => `一张护手霜的产品图，做成 14 秒的竖屏广告。装好 Nomi 第一次打开，这份项目就在里面。<a href="${film}">看 Nomi 的 90 秒宣传片</a>`,
    filmsHeading: '先看片子。',
    filmsLede: '点一张就放。每条 90 秒：前面看怎么做的，后面看成片。',
    films: { ember: '香水', apex: '跑车', tempo: '手表', roast: '咖啡', river: '灯会', kite: '电影节' },
    filmsNote: '片中使用 Nomi 桌面组件演示，项目、部分助手回复和生成素材已预先准备，等待时间经过剪辑。部分审批、费用与导出状态为演示，实际功能、价格与处理方式取决于所选版本、模型服务和配置。画面包含三维渲染、后期合成和 AI 辅助制作。',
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
