import { keep } from './keep.mjs'

// 官网有日文页的就连过去；教程各篇、提示词库、算钱的工具还没有日文页，连英文的。
const JA = 'https://nomiaqm.com/ja'

export default {
  file: 'docs/readme/README.ja.md',
  language: '日本語',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: '商品写真1枚から、<br>広告動画を1本',
  lede: `キャンバスでカットを作り、タイムラインで仕上げる。${keep('ひとつのアプリで完結。')}<br>サブスクなし。${keep('払うのは使ったモデルの分だけ。')}<br>無料でオープンソース。${keep('作品は自分のパソコンに保存。')}`,
  download: { mac: 'Mac 版をダウンロード', windows: 'Windows 版をダウンロード' },
  links: { film: 'Nomi&nbsp;の紹介動画', intel: 'Intel&nbsp;Mac&nbsp;版', guide: 'インストール手順' },
  coverAlt: '修正依頼が来ても、撮り直すのはそのカットだけ。香水の広告とそのタイムライン：カット 3 の同じボトルの背景が、氷河から火山に変わる。',
  films: { tempo: '腕時計', apex: 'スポーツカー', roast: 'コーヒー', ember: '香水' },
  adAlt: 'ハンドクリームの商品写真 1 枚と、それをもとに作った 3 カット、字幕の入った縦型の完成動画。',
  adPrice: ({ roughUsd, tier }) => `商品写真 1 枚と 3 カットの生成にかかった額は、${keep(`約 ${roughUsd}（${tier}）`)}`,
  nav: { made: keep('作り方'), can: keep('できること'), cost: keep('かかるお金'), download: keep('ダウンロード'), questions: keep('よくある質問'), sponsors: keep('スポンサー'), community: keep('コミュニティ') },
  headings: {
    made: 'この動画の作り方', can: 'ほかにできること', cost: 'かかるお金', download: 'ダウンロードとインストール', guide: 'インストール手順', after: 'インストールしたら',
    questions: 'よくある質問', sponsors: 'スポンサー', community: 'コミュニティ', teams: 'チーム向け', developers: '開発者向け', license: '貢献とライセンス',
  },
  made: {
    note: ({ roughUsd }) => `**ハンドクリームの広告**（ダウンロードボタンの下の動画）は、実際に Nomi で作りました。話しかけたのは 5 回で、商品写真も 3 つのカットも AI が生成し、最初のひと通りにかかったのは約 ${roughUsd} です（[内訳は下にあります](#かかるお金)）。その後、変えたのは 2 か所です。最後のカットを同じ商品写真から作り直して端を切り落とし、音楽を商用でも無料で使える曲に差し替えました。プロジェクトはアプリに付属しているので、開いて確かめられます。

**腕時計、スポーツカー、コーヒー、香水の 4 本**は、アプリの使い方を見せるために作った 90 秒のデモです。プロジェクト、素材、アシスタントの返答の一部、金額の表示はあらかじめ用意したものです。中に出てくる広告の映像は 3D レンダリング、合成、AI 生成を組み合わせたもので、最初から最後まで Nomi で作ったわけではありません。ハンドクリームの金額を目安にしないでください。

画面はすべて本物で、待ち時間はカットしています。実際の機能と料金は、お使いのバージョンと${keep('モデルによって異なります。')}`,
    said: `ハンドクリームの広告で Nomi に伝えた 5 回のうち、最初の 2 回はこうです。`,
    opening: () => [
      '「冬禾」というハンドクリームを売っています。白い金属チューブに深緑のキャップです。商品写真がまだないので、まず白背景で 1 枚作って……',
      'その写真を使って、TikTok 向けの 15 秒の縦型広告を作って。冬の乾いてひび割れた手から始めて、クリームをなじませる質感、最後は商品とひと言で……',
    ],
    canvas: '**キャンバスでは**、商品写真が 3 つのカットすべてにつながっています。商品が映る場面は、どれも同じチューブです。',
    canvasAlt: 'Nomi のキャンバス：ハンドクリームの商品写真が、乾いた手、クリームを出す手元、窓辺に立つ商品の 3 カットにつながっている。',
    edit: ({ filmSeconds }) => `**タイムラインでは**、3 つのカットと字幕と音楽を ${filmSeconds} 秒にまとめてあり、そのまま書き出せます。`,
    editAlt: 'Nomi の編集画面：上に完成した縦型広告、下のタイムラインに字幕、3 つのカット、音楽が並んでいる。',
    yours: (site) => `Nomi をインストールして開くと、最初に表示されるのがこのプロジェクトです。字幕を変えるのも、自分の写真に差し替えるのも無料です。気に入らないカットは、[そのカットだけ作り直せます](${site}/docs/guides/redo-one-shot)。`,
  },
  can: {
    head: [keep('やりたいこと'), 'Nomi では'],
    rows: (site) => [
      [`商品も人物も${keep('同じ見た目に')}`, `それぞれに参照画像を 1 枚決めておけば、登場するカットに自動で使われます。[しくみ（英語）](${site}/docs/guides/consistent-product-character)`],
      ['まず安く試す', '一部の動画モデルにはサンプルモードがあります。480p で動きと構図を確かめ、よければワンクリックで高画質版を作れます。'],
      [`カメラの位置と動きを${keep('決める')}`, `3D の空間に人物、小物、照明、カメラを置き、その 1 コマやカメラの動きを参照としてモデルに渡せます。アプリでは 3D-BOX という名前です。`],
      [`画像の一部${keep('だけ直す')}`, '画像をレイヤーに分け、1 枚だけを動かす、縮める、消す、描き足す。結果は新しいバージョンとして保存されます。'],
      [`アシスタント${keep('に任せる')}`, '原稿を読んでカットに分け、画像や動画を作り、タイムラインに並べます。初期設定では、お金がかかる前に必ず確認します。'],
      [`そのまま${keep('仕上げまで')}`, '動画、画像、音楽、字幕をそれぞれのトラックに並べ、縦、正方形、横のどれでも MP4 で書き出せます。'],
      [`今のモデルを${keep('そのまま使う')}`, `APIMart、Kie.ai、Volcano Engine、ModelScope、RunningHub を内蔵しています。手元やクラウドの ComfyUI もつなげます。ほかのプロバイダーも[たいていつなげます](#よくある質問)。`],
    ],
    models: () => `動画、画像、音声のモデルを内蔵：Seedance、Kling、Veo、Wan、MiniMax、Nano Banana、GPT Image、Seedream、Suno など。[モデル一覧](${JA}/models)`,
    more: (site) => `[機能一覧](${JA}/features) · [プロンプト集（英語）](${site}/prompts) · [スキル集（英語）](${site}/skills) · [ガイド](${JA}/docs)`,
  },
  cost: {
    free: `Nomi は無料です。アカウント登録もサブスクもありません。お金がかかるのは AI モデルだけです。モデルを提供するサイトで自分のアカウントを作り、そこに直接払います。そのサイトでもらえるキー（英数字の文字列）を Nomi に貼り付けると、Nomi があなたのアカウントで画像や動画を作れるようになります。[キーのもらい方](#インストールしたら)`,
    example: `ハンドクリームの広告の映像を、最初から最後まで 1 回作るとこうなります。`,
    head: ['内容', '計算', '金額'],
    photo: ['商品写真', '1 枚'],
    shots: ({ shots, seconds, tier, rate }) => [`3 カット、Seedance 2.0 mini、${tier}`, `${shots} カット × ${seconds} 秒 ×&nbsp;${rate}`],
    total: '合計',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `作り直しは別にかかります。アシスタントとの会話も別で、このときの 5 回は ${chatModel} を使い、定価で約 ${chat} でした。`,
    after: ({ higherTier, higherUsd, asOf }) => `映像を ${higherTier} にすると、同じ内容で約 ${higherUsd} です。動画の単価は ${asOf('ja-JP')}時点の APIMart の公開価格、商品写真は実際に請求された額です。価格は変わるので、アプリ内の見積もりを目安にしてください。`,
    consent: '内蔵の APIMart では、送信ボタンの横に見積もりが出ます。初期設定では、あなたが承認するまでお金はかからず、承認した内容がそのまま送られます。',
    disclosure: `**開示：** いつも自分のキーを使い、プロバイダーに直接払います。Nomi が間に入ることも、転売することもありません。どのプロバイダーも自分で選んだものに置き換えられます。このページの APIMart のリンクには紹介コードが入っています。`,
    more: (site) => `[料金](${JA}/pricing) · [費用の計算ツール（英語）](${site}/tools/ai-video-cost-calculator)`,
  },
  install: {
    latest: (site) => `ファイル名をクリックすると、最新版をダウンロードできます。各バージョンの変更点は[更新履歴（英語）](${site}/changelog)にあります。`,
    head: ['システム', 'ビルド', 'ダウンロード'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Linux、Windows arm64、macOS ユニバーサル版のインストーラーは現在公開していません。アプリの画面は英語と中国語です。',
    unsigned: 'インストーラーにはまだ署名がないため、初回起動時にシステムに止められます。お使いのシステムの手順を開いて、そのとおりに許可してください。',
    mac: { title: `macOS での初回起動`, before: `現在の macOS ビルドは **Apple Developer ID による署名も公証もされていない**ため、初回起動時に macOS にブロックされることがあります。上の直接ダウンロードか、公式の Nomi ウェブサイトと GitHub リポジトリからのリンクだけを使ってください。

1. 対応する DMG をダウンロードして開き、ウィンドウ内で **Nomi** を **Applications** にドラッグします。
2. Applications から Nomi を開きます。macOS が **“Nomi” Not Opened** と表示したら、**Done** をクリックし、**System Settings → Privacy & Security** を開いて **Security** までスクロールし、Nomi のメッセージの横にある **Open Anyway** をクリックして確定します。macOS 15 以降では、アプリを右クリックして **Open** を選んでもこのプロンプトを通過できません（macOS 14 以前では引き続き利用できます）。

macOS が Nomi を「壊れている」と表示した場合に限り、まずインストーラーが公式の Nomi のリンクから入手したものであることを確認してから、次を実行してください。`, after: `Gatekeeper をシステム全体で無効にしないでください。更新するには、対応する DMG をダウンロードし、Nomi を終了してから、新しい Nomi を Applications にドラッグして **Replace** を選びます。` },
    windows: { title: `Windows での初回起動`, body: `インストーラーには Authenticode 署名がありません。SmartScreen のプロンプトで、**More info** → **Run anyway** を${keep('選んでください。')}` },
    slow: '**ダウンロードが遅いときは：** 上のボタンと表は nomiaqm.com からダウンロードします。途中で止まったら、最初からやり直さず、ブラウザのダウンロード一覧から再開してください。それでも終わらなければ [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions) で教えてください。',
    after: ({ signup }) => [
      '**付属のハンドクリームの動画を開く。** 字幕をひとつ変えて再生してみてください。登録も支払いも要りません。',
      [
        `**モデルをつなぐと、新しいカットを作れます。** Nomi で **Connect** をクリックします。内蔵の APIMart なら、1 つのアカウントで画像も動画も音楽も作れます。手順は 3 つです。`,
        `**登録する。** [APIMart](${signup}) でアカウントを作ります。すでにあれば${keep('ログインします。')}`,
        `**チャージする。** 公式サイトには Visa、Mastercard、Alipay、PayPal が載っていて、使えるものは地域によって変わります。月額料金はなく、使った分だけ引かれます。使わなかった分は、チャージから 7 日以内なら返金を申請できます。`,
        `**キーをもらう。** APIMart の **API Keys** ページでキーを作り、\`sk-\` で始まる文字列をコピーします。Nomi に戻り、**Connect APIMart** の画面で **After step 3, paste your key here** の欄に貼り付けます。キーは自分のパソコンにだけ保存されます。`,
      ],
      `**作りたいものを伝える。** アシスタントに話しかけるか、絵コンテ表にストーリーを書いて始めます。気に入ったテイクを残して並べ、MP4 を書き出します。`,
    ],
    more: () => `[クイックスタート](${JA}/quickstart) · [ガイド](${JA}/docs)`,
  },
  questions: [
    [`内蔵されていないプロバイダーも使えますか？`, `たいてい使えます。OpenAI 互換の API と ComfyUI はそのままつながります。それ以外は **Let AI connect it for me** をクリックすると、Claude Code か Codex がプロバイダーのドキュメントを読みます。キーは自分で Nomi に貼り付けるので、AI には見えません。[手順（英語）](docs/guide/model-connection-en.md)。うまくいかないときは、キーを含めずにエラーを [Issues](https://github.com/aqm857886159/Nomi/issues) に${keep('貼ってください。')}`],
    [`ファイルはどこにありますか？`, `プロジェクトのフォルダ、プロンプト、暗号化された API キーは、自分のディスクに保存されます。基本的な匿名のクラッシュ・ヘルス診断は送信前にアプリ内で通知され（お住まいの地域に応じて初期状態がオンまたはオプトインになります）、**Settings → General → Privacy & diagnostics** からいつでもオフにできます。API キー、あなたのファイル、画像、動画が収集されることは${keep('ありません。')}`],
    ['月額制の Web ツールと何が違いますか？', 'アプリは無料でオープンソース、プロジェクトは自分のディスクにある普通のフォルダです。モデルは自分で選び、月額ではなく使った分だけ払います。'],
    ['nomi.ai と同じものですか？', 'いいえ。あちらは AI コンパニオンのチャットで、この Nomi は AI 動画アプリです。'],
  ],
  sponsors: {
    lede: `スポンサーのおかげで、Nomi は無料でオープンソースのままでいられます。スポンサーになっても、Nomi の初期設定に選ばれるわけではありません。どこにつなぐかは自分で選び、自分のキーで直接払います。下の価格は各社が自分で書いたものです。[ここに載せたい方へ](#コミュニティ)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 単一の API で 400 以上の主要 AI モデル（Seedance、Kling、MiniMax、Nano Banana、Veo など 8,000 以上のバージョン）にアクセスでき、高同時実行・従量課金・エンドツーエンド暗号化・無料 API テストに対応しています。Nomi にはすでに任意のプロバイダーとして組み込まれており、自分の Enterprise-Shared API キーを貼り付けるだけで使えます。<b><a href="https://www.runninghub.ai/call-api?source=github">無料で API を試す →</a></b>（割引・無料テストのお問い合わせ：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>）。Nomi を支援してくれている RunningHub に感謝します！`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">動画生成 API｜Metaso</a></b><br />【MiniMax H3】 8,000 基の GPU で、1 秒あたり 0.01 人民元から動画を生成できます。料金は 768p で ¥0.01/s、1080p で ¥0.016/s から。OpenAI 互換 API と ComfyUI に対応し、30 秒の動画を一度に生成できます。ローカル環境での運用よりも低コストです。<br />【HappyWan】 期間限定で 42% オフ！<br />🎁 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi 専用リンク</a></b>から登録すると、ボーナスクレジットと限定割引が受け取れます。<br /><i>Nomi にはまだ Metaso 用のプリセットがありません。OpenAI 互換のエンドポイントとして手動で追加できます。<b>Let AI connect it for me</b> をクリックすると、Claude Code または Codex があなたのキーを使って接続を設定します。Nomi にご協賛いただいた Metaso に感謝します！</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 動画と複数画像リファレンス生成に特化した API プラットフォームです。Seedance 2.0 / 2.5、Wan 3、MiniMax などの主要モデルに対応し、OpenAI 互換で従量課金です。Nomi にはまだ組み込みのプリセットがありません。<b>Let AI connect it for me</b> をクリックすると、Claude Code または Codex があなたのキーで接続してくれます。Nomi を支援してくれている Gway に感謝します！ <i>（Gway のリンクには紹介コードが含まれています。）</i>`],
    ],
  },
  community: {
    before: `- 質問、ワークフロー共有、今後の予定：[GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- バグ報告と機能リクエスト：[GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- リリースノートと短いデモ：[Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat のユーザーグループもあります。QR コードを読み取って友だちに追加（**TZ857886159**）していただければ、グループに招待します。`,
    qrAlt: `WeChat の QR コード。友だちに追加すると Nomi ユーザーグループに招待します`,
    after: `Claude Code か Codex を使っているなら、エラーと[このプロンプト（英語）](docs/guide/codex-issue-fix-prompt-en.md)を一緒に渡すと、直してくれることがよくあります。ほかの人も困りそうな問題は教えてください。Nomi 本体で直します。`,
  },
  teams: `実際の制作に Nomi を取り入れたいチームへ。機能の追加開発、社内システムとの連携、導入、継続的なサポートを、すべて AGPL のもとで引き受けます。[プロジェクトについて相談する](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml)。フォームは公開されるので、短い概要だけを書いてください。パスワードやキー、個人の連絡先、予算、NDA の対象になる内容は書かないでください。`,
  developers: {
    needs: 'Node.js 24.15 以上と pnpm が必要です。Docker とデータベースは要りません。',
    checks: 'よく使うチェック：`pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Claude Code や Codex などの AI アシスタントは、MCP 経由で Nomi を操作できます。プロジェクトを作り、脚本、絵コンテ、キャンバスを編集します。支払いと書き出しは、Nomi であなたが承認するまで行われません。**Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** を開くと、Claude Code、Codex、Cursor、Claude Desktop、WorkBuddy をワンクリックで接続できます。設定は手で打たず、そこからコピーしてください。お使いのパソコンでだけ使える署名が入っています。[このガイド（英語）](docs/integrate-with-your-agent-en.md)をアシスタントに渡して、自分でつながせることもできます。[MCP クライアントの${keep('接続（英語）')}](${site}/docs/mcp/connect-clients)`,
  },
  license: `バグ報告、機能提案、ドキュメント、コードによる貢献を歓迎します。CLA への署名は不要で、貢献は AGPL-3.0-only のもとで受け入れられます。

- [バグを報告する](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [機能をリクエストする](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [質問する、アイデアを共有する](https://github.com/aqm857886159/Nomi/discussions)

同梱の FFmpeg と ffprobe のライセンスとソースコードは[サードパーティーに関する通知（英語）](THIRD_PARTY_NOTICES.md)にあります。

2026-08-01 から AGPL-3.0-only です。v0.18.1 までのリリースは Apache-2.0 ${keep('のままです。')}

[LICENSE](LICENSE) をご覧ください。ソースコードを開示しないクローズドソース版の Nomi は提供していません。`,
}
