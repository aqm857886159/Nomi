// 官网活演示（src/siteDemo）的文案：播放器公用的几句 + 每条演示的说明、字幕、结束语。
// 字幕按拍子写在脚本里（demos/*.ts 用键名引用），这里只放文字。
export const zhSiteDemo = {
  player: {
    pause: '暂停演示',
    resume: '继续演示',
    replay: '重播演示',
    start: '自动演示',
    desktopOnlyTitle: '这一步要在 Nomi 桌面版里做',
    desktopOnlySpend: '在 Nomi 里点它，会先让你看清这一镜用哪个模型、约价多少，你确认了才发出去。演示里不会真的发。',
    desktopOnlyLocal: '这一步要用到你电脑上的 Nomi：读写你的文件、调用你自己接入的模型。演示里不会真的执行，下载后就能用。',
    desktopOnlyElsewhere: '在 Nomi 里，这一下会带你去另一页（比如分镜方案页）。演示里只放了生成页这一面，下载后就能用。',
    download: '下载 Nomi',
    keepExploring: '接着看',
  },
  canvasTour: {
    label: '示例项目「修好一个小机器人」· 真实的 Nomi 画布，可以直接点',
    select: '点一个镜头：下面就是它的提示词、模型和参数',
    model: '每一镜都能单独换模型',
    switch: '换一镜，提示词跟着换',
    minimap: '镜头多了，用小地图找',
    fit: '一键看全整个项目',
    outro: '轮到你了：点一下画布，拖动、缩放、点开任意镜头都行',
  },
  listView: {
    label: '功能：画布 ↔ 列表 · 同一个项目，两种看法',
    toList: '镜头多了？一键切到列表',
    cards: '按镜号排好，一镜一张卡',
    open: '点开一镜：大图和提示词都在这，接着就能改',
    back: '返回列表，接着过下一镜',
    toCanvas: '一键切回画布，摆放和缩放都没变',
    outro: '轮到你了：点左上角的切换按钮，自己来回试试',
  },
}

export const enSiteDemo: typeof zhSiteDemo = {
  player: {
    pause: 'Pause demo',
    resume: 'Resume demo',
    replay: 'Replay demo',
    start: 'Play demo',
    desktopOnlyTitle: 'This step runs in the Nomi desktop app',
    desktopOnlySpend: 'In Nomi, this first shows which model the shot uses and its estimate, and only sends once you confirm. The demo never sends anything.',
    desktopOnlyLocal: 'This step needs Nomi on your computer: it works with your files and the models you connect. The demo doesn’t run it — download Nomi to use it.',
    desktopOnlyElsewhere: 'In Nomi, this takes you to another page (like the storyboard plan). The demo only includes the generation page — download Nomi to use it.',
    download: 'Download Nomi',
    keepExploring: 'Keep exploring',
  },
  canvasTour: {
    label: 'Example project “Fixing a Little Robot” · the real Nomi canvas — click anything',
    select: 'Click a shot: its prompt, model and settings open below',
    model: 'Switch the model for any single shot',
    switch: 'Pick another shot and its prompt follows',
    minimap: 'Lots of shots? Find them on the minimap',
    fit: 'See the whole project in one click',
    outro: 'Your turn: click the canvas, then drag, zoom or open any shot',
  },
  listView: {
    label: 'Feature: canvas ↔ list · one project, two ways to look',
    toList: 'Lots of shots? Switch to the list',
    cards: 'Shots in order, one card each',
    open: 'Open one: the full image and its prompt, ready to edit',
    back: 'Back to the list for the next shot',
    toCanvas: 'Switch back — the canvas is exactly as you left it',
    outro: 'Your turn: use the switch at the top left to flip back and forth',
  },
}
