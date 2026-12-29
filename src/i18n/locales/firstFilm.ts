// 第一次打开：第一屏上的字。片子自己的字幕和那段对话在 electron/shared/firstFilm.ts。
export const zhFirstFilm = {
  screen: {
    title: '跟 Nomi 说了五句话，\n做出了这条片子',
    lead: '先拿它试手：这行字换成你的，\n画面换成你的照片。',
    open: '改这行字',
    noAccount: '不用注册，不花钱。\n要 Nomi 替你拍新画面，才要开户充值。',
    play: '从头放，带声音',
    stop: '停下',
    how: '这条片子是怎么说出来的',
    gotProduct: '点「生成」，出了产品图',
    gotShots: '再点一次「生成」，出了三段画面',
    moreWays: '别的开头方式',
  },
}

export const enFirstFilm: typeof zhFirstFilm = {
  screen: {
    title: 'Five messages to Nomi\nmade this film',
    lead: 'Try it on this one first: put in your own line,\nthen your own photos.',
    open: 'Edit line',
    noAccount: 'No sign-up, nothing to pay.\nYou only need an account and a balance when Nomi shoots something new for you.',
    play: 'Play from the start with sound',
    stop: 'Stop',
    how: 'The messages that made this film',
    gotProduct: 'One click on Generate made the product photo',
    gotShots: 'One more click made the three shots',
    moreWays: 'Other ways to start',
  },
}
