import { english } from './contentEn.mjs'
import { macFloor } from './contentShared.mjs'
import { homePriceComparison } from './prices.mjs'

const comparison = homePriceComparison('ja')
const estimate = '料金を見積もれるモデルなら、生成前に金額の目安がわかります。'

export const japanese = {
  path: '/ja/', htmlLang: 'ja', ogLocale: 'ja_JP',
  meta: {
    title: 'Nomi | サブスク不要のAI映像制作ツール',
    description: `月額料金不要のオープンソースAI動画制作ツール。${comparison.titleLines.join('')}。${estimate}自分のAPIキーや中継サービス、ローカルのComfyUIも使えます。`,
    imageAlt: 'Nomiの映像制作キャンバス（英語版）',
  },
  nav: {
    ariaLabel: 'メインメニュー', features: '機能', models: 'モデル', prompts: 'プロンプト（英語）', skills: 'スキル',
    watch: '動画（英語）', docs: 'ガイド', pricing: '料金', quickstart: '使い方', github: 'GitHub', download: '無料で入手', menu: 'メニュー',
    locale: '中文', localeLabel: '中国語に切り替える',
    localeHint: { text: '查看中文版 →', close: '关闭', lang: 'zh-CN', prefix: 'zh' },
  },
  hero: {
    titleLines: ['AI広告の世界で、', 'いちばんヤバいキャンバスへ'],
    lede: '商品写真を入れれば、完成した広告に。無料・オープンソース。料金は使ったモデルの分だけ。',
    download: '無料ダウンロード',
    platforms: 'Mac / Windows',
    filmLabel: '紹介映像',
    posterAlt: 'Nomiの編集画面。点火のカットを再生中で、下に4つのカットと音楽が並ぶ（英語版）',
    play: '紹介映像を見る（90秒・英語）',
    filmMetaTitle: 'Nomi「Dual Control」90秒の紹介映像（英語版）',
    filmMetaDesc: '「ママ、明日の朝は誰が起こしてくれるの？」宇宙に向かう母と娘の約束。初飛行の広告を手がける監督が、Nomiで脚本を書き直し、3カット目の点火シーンを撮り直します。',
  },
  films: { title: 'まずは映像で', body: '前半は作業の画面、後半は完成した広告です（英語）。' },
  stepLabels: { script: '脚本', storyboard: '絵コンテ', reference: '画づくり', layer: '修正', sound: '音', formats: '納品' },
  price: {
    ...comparison,
    more: '料金表と出典を見る',
  },
  yours: {
    titleLines: ['月額料金は不要、', '選んだ接続先に直接お支払い'],
    body: '自分のAPIキー、中継サービス、ローカルのComfyUIが使えます。プロジェクトも完成した動画も手元のパソコンに保存されます。',
    beforeYouPay: `${estimate}料金を公開していない中継サービスでは、金額は表示されません。`,
    shotAlt: '概算料金の例。最初と最後のフレームとプロンプトを入れ、生成ボタンに「about 7.1 credits」と表示されている',
  },
  flow: {
    titleLines: ['カットを重ねて、', 'ひとつの物語に'],
    body: '脚本はあるのに撮り方が浮かばない？ワンクリックで1カットずつに分かれます。',
    shotAlt: '6カットを並べた生成キャンバス', more: 'すべての機能を見る',
    liveDemoTitle: 'Nomiのリスト表示デモ（英語版）。同じ作品をキャンバスとリストで切り替えられます。',
  },
  questions: { more: 'すべての質問を見る' },
  closing: { titleLines: ['無料、', 'あなたのパソコンの中で'], alt: '宇宙船の窓辺に座るNomi' },
  community: {
    description: 'Nomiは一人の開発者から始まりました。制作中に困ったことがあれば、ぜひお知らせください。新しいモデルの接続や開発に参加したい方も歓迎します。',
    discussion: '意見交換', issues: '不具合を報告', bilibili: 'Bilibili',
    authorAlt: '開発者のWeChatのQRコード', groupAlt: 'NomiユーザーグループのWeChatのQRコード',
    groupTitle: 'Nomiユーザーグループ', groupValid: '{date}まで有効',
    authorTitle: '開発者のWeChat', authorAdd: '友だちに追加すると招待を受け取れます',
    expiredTitle: '開発者に招待を依頼する', expiredSub: 'グループのQRコードを更新中 · {wechatId}', teamsWechat: 'WeChat {wechatId}',
    teamsTitle: '制作現場への導入をご検討中の方へ', teamsDescription: 'カスタマイズや他のツールとの連携、AGPLに沿った導入、運用後の改善もご相談ください。',
    submit: 'プロジェクトについて相談する',
  },
  footer: {
    sitemapLabel: 'サイト内のリンク', pricing: '料金', changelog: '更新履歴（英語）',
    faq: 'よくある質問', alternatives: 'LibTVとの比較（英語）', docs: 'ガイド', community: 'コミュニティ',
    openSource: 'GitHubでソースを見る', license: 'オープンソース · AGPL-3.0', locale: '简体中文',
  },
  quickstart: {
    path: '/ja/quickstart',
    meta: {
      title: 'Nomiの使い方 | インストールから最初のカットまで',
      description: 'Nomiをインストールしてモデルを接続し、つくりたい映像を伝えてMP4に書き出すまでの4ステップ。人物の顔をそろえるコツや、生成できないときの確認方法も紹介します。',
      imageAlt: 'Nomiの使い方',
    },
    titleLead: 'ダウンロードから', titleEmphasis: '最初のカットまで',
    steps: [
      { id: 'install', label: 'インストール', title: 'パソコンに合った版をダウンロード', description: 'インストーラーは署名前のため、初回は警告が出ることがあります。公式の配布元から入手したことを確認してから進めてください。' },
      { id: 'connect', label: '接続', title: '使いたいモデルをつなぐ', description: '使いたいモデルを扱う接続先を選びます。図はAPIMartの例です。自分のキーを貼り付けてください。中継サービスやローカルのComfyUIも使えます。困ったら「Connect with my AI assistant」を選んでください。', imageAlt: 'APIMartの接続例：3つの手順と、キーの貼り付け欄（英語版）' },
      { id: 'ask', label: '指示', title: 'つくりたい映像を伝える', description: '新規プロジェクトを開き、右のエージェントに「夕暮れの路地で少年がロボットを拾う場面を、3カットで15秒に」のように伝えます。初期設定では生成前に確認が入ります。自動実行に切り替えても、取り消せない操作は毎回確認します。', imageAlt: 'Nomiの入力欄に書いた指示（英語版）' },
      { id: 'export', label: '書き出し', title: 'テイクを選び、順番を整えて書き出す', description: '気になるカットだけ、絵コンテでプロンプトやモデルを変えて撮り直せます。人物の顔をそろえるには参照カードを固定します。タイムラインで順番と尺を整え、MP4に書き出しましょう。', imageAlt: 'タイムラインに4カットを並べたプレビュー画面（英語版）' },
    ],
    installTip: 'Macでは「システム設定」→「プライバシーとセキュリティ」→「このまま開く」を、WindowsのSmartScreenでは「詳細情報」→「実行」を選びます。',
    faqTitle: 'よくある質問',
    faq: [
      { question: '料金はいくらですか？', answer: 'Nomi本体は無料です。有料の生成は選んだ接続先の課金方式で直接支払います。ModelScopeなどの無料枠や、クラウドサービスへの支払いが不要な手元のComfyUIも使えます。' },
      { question: '高性能なGPUは必要ですか？', answer: 'クラウドAPIを使う場合は一般的なノートパソコンで十分です。GPUをお持ちなら、ローカルのComfyUIで生成することもできます。' },
      { question: '素材はアップロードされますか？', answer: 'プロジェクトは手元に保存されます。外部モデルを呼び出すときは、その生成に必要な素材や指示が接続先に送られます。' },
      { question: '仕上げまでエージェントに任せられますか？', answer: '人物やキーフレーム、動画の生成からタイムラインへの配置まで頼めます。最後の書き出しは自分で行います。途中で確認が入ったら内容を読んで返答してください。' },
    ],
    routesTitle: 'こんな映像をつくるには',
    routes: [
      { id: 'same-face', title: 'どのカットにも同じ人物を出したい', body: '人物の参照カードを固定し、登場するカットにつなげます。毎回同じ画像をモデルに渡せます。', link: '/prompts/character', linkLabel: '人物のプロンプト（英語）' },
      { id: 'blocking', title: '同じカットの別テイクを比べたい', body: 'キャンバスで同じノードから再生成すると、前のテイクも残ります。並べて見比べてから動画化や編集に進めます。', link: '/features#canvas-versions', linkLabel: 'テイクの管理方法' },
      { id: 'camera', title: 'カメラを動かしたい', body: 'プロンプト集から寄り、引き、パン、追従、回り込みなどの動きを選び、カットに適用します。', link: '/prompts/camera', linkLabel: 'カメラワークの例（英語）' },
      { id: 'pick-model', title: 'どのモデルを使うか迷っている', body: 'モデル一覧で生成方法、尺、対応サービスを見比べてみましょう。', link: '/models', linkLabel: 'モデル一覧' },
      { id: 'sound', title: '字幕と音楽を入れたい', body: 'プレビューに切り替え、タイムラインの下から字幕や音楽を追加してMP4に書き出します。', link: null, linkLabel: null },
      { id: 'lip-sync', title: '口の動きをセリフに合わせたい', body: '正確なリップシンクにはまだ対応していません。専用ツールで処理した映像を読み込んでください。', link: null, linkLabel: null },
    ],
    gotchasTitle: '困ったときは',
    gotchas: [
      { id: 'no-generate', title: 'モデルを接続しても生成できない', body: 'モデル選択欄で利用できない理由を確認してください。キーが正しいか、接続先でそのモデルが有効になっているかを確認します。' },
      { id: 'faces-differ', title: 'カットごとに顔が変わる', body: '人物の参照カードがそれぞれのカットにつながっているか確認し、気になるカットだけ再生成します。' },
      { id: 'agent-stops', title: 'エージェントが途中で止まった', body: '長い作業や料金が発生する処理の前に、確認を待っていることがあります。質問を読み、問題がなければ続行を指示してください。' },
    ],
    nextTitle: '次に試すこと',
    next: [
      { path: '/features', label: '機能一覧' }, { path: '/models', label: 'モデル一覧' },
      { path: '/prompts', label: 'プロンプト集（英語）' }, { path: '/skills', label: 'スキル集' },
    ],
    mcpGuide: 'MCPガイド（中国語）',
  },
  download: {
    title: 'パソコンに合った版を選んでください',
    windows: 'Windows x64', windowsHint: 'Windows 10 / 11 · .exe形式',
    macArm: 'Appleシリコン搭載Mac', macArmHint: `macOS ${macFloor}以降 · M1 / M2 / M3 / M4 · .dmg形式`,
    macIntel: 'Intel搭載Mac', macIntelHint: `macOS ${macFloor}以降 · Intelプロセッサ · .dmg形式`,
    startedTitle: 'ダウンロードを開始しました',
    switchVersion: '違う版ですか？ 別の版を選ぶ',
    windowsGuideTitle: 'Windowsで初めて起動するとき',
    windowsGuideSummary: 'デジタル署名はありません。このサイトかNomiのGitHubからのみ入手してください。',
    windowsSteps: ['ダウンロードした.exeを開きます。', '「WindowsによってPCが保護されました」と出たら「詳細情報」→「実行」を選びます。'],
    macGuideTitle: 'Macで初めて起動するとき',
    macGuideSummary: 'Appleの署名はありません。このサイトかNomiのGitHubからのみ入手してください。',
    macSteps: [
      'DMGを開き、Nomiを「アプリケーション」にドラッグします。',
      'Nomiを開きます。警告が出たら閉じてください（ゴミ箱に移さない）。',
      `「システム設定」→「プライバシーとセキュリティ」で「このまま開く」を選びます。${macFloor <= 12 ? '（macOS 12では「システム環境設定」→「セキュリティとプライバシー」→「一般」）' : ''}`,
    ],
    macDamaged: '「壊れている」と出たら、公式の配布元か確認して「ターミナル」で実行します',
    macCommand: english.download.macCommand,
  },
  a11y: { skip: '本文へ移動', close: '閉じる' },
}
