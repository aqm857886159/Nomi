<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi：サブスクリプション不要のプロ品質 AI 動画キャンバス。6つの生成済みカットを並べた Nomi キャンバス。" width="100%" />
  </a>
</p>

<h1 align="center">Nomi — サブスクリプション不要のプロ品質 AI 動画キャンバス</h1>

<p align="center">
  自分のリレー、API キー、またはローカル ComfyUI を接続。脚本から完成映像まで一箇所で完結し、支払うのは選んだモデルチャネルに対してのみ。<br />
  オープンソース（AGPL-3.0）、ローカルファースト、macOS と Windows に対応。
</p>

<p align="center">
  <a href="#ダウンロード"><b>ダウンロード</b></a> ·
  <a href="https://nomiaqm.com/en/">公式サイト</a> ·
  <a href="https://nomiaqm.com/en/features">機能一覧</a> ·
  <a href="https://nomiaqm.com/en/models">モデル一覧</a> ·
  <a href="https://nomiaqm.com/en/pricing">料金の透明性</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">クイックスタート</a> ·
  <a href="https://nomiaqm.com/en/docs">ドキュメント</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">リリースノート</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit ミラー</a> ·
  <a href="#コミュニティ">コミュニティ</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="最新リリース" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="プラットフォーム" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="ライセンス" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90秒フル紹介映像を見る（01:30 · 音声付き）</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 を直接再生</a> ·
  <a href="https://nomiaqm.com/?film=1#film">中国語版（中文版）</a>（<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>）
</p>

## 概要

- **何であるか：** デスクトップ版のプロ品質 AI 動画キャンバスです。ストーリーをカットに分け、カットごとにキーフレームと動画を生成し、タイムラインに並べて MP4 として書き出せます。
- **料金：** Nomi 自体は無料です。Nomi のアカウントもサブスクリプション料金もありません。自分の API キー（BYOK）や従量課金チャネル（内蔵の APIMart など）を接続し、生成ボタンを押す前に予想コストを確認でき、選んだモデルチャネルにのみ支払います。
- **接続先：** 内蔵 APIMart、Kie.ai、Volcengine、ModelScope、RunningHub、任意の OpenAI 互換エンドポイント・リレー、さらにローカルまたはクラウドの ComfyUI ワークフローのワンクリック読み込みに対応。
- **エージェント：** キャンバス内のエージェント編成と内蔵 MCP サーバーにより、Claude Code、Codex、Cursor から Nomi を直接操作できます。
- **ローカルファースト：** プロジェクトはディスク上の通常のフォルダとして保存され、API キーはあなたのマシン上に暗号化して保管されます。
- **対応プラットフォーム：** macOS（Apple Silicon と Intel）および Windows。
- **ライセンス：** 2026-08-01 から AGPL-3.0-only です。v0.18.1 までのリリースは Apache-2.0 で公開されており、そのライセンスのままです。
- **名前について：** この Nomi は AI 動画制作アプリです。nomi.ai の AI コンパニオンチャットボット Nomi とは無関係です。
- **公式サイト（nomiaqm.com）：** [機能一覧](https://nomiaqm.com/en/features) · [モデル一覧](https://nomiaqm.com/en/models) · [プロンプト集](https://nomiaqm.com/en/prompts) · [スキル集](https://nomiaqm.com/en/skills) · [料金の透明性](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [クイックスタート](https://nomiaqm.com/en/quickstart) · [ドキュメント](https://nomiaqm.com/en/docs) · [リリースノート](https://github.com/aqm857886159/Nomi/releases)（[v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md)）

## ダウンロード

| システム | ビルド | ダウンロード |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

対応しているリリース対象は macOS arm64/x64 と Windows x64 です。Linux、Windows arm64、macOS ユニバーサル版のインストーラーは現在公開していません。

<details>
<summary><b>macOS での初回起動</b></summary>

現在の macOS ビルドは **Apple Developer ID による署名も公証もされていない**ため、初回起動時に macOS にブロックされることがあります。上の直接ダウンロードか、公式の Nomi ウェブサイトと GitHub リポジトリからのリンクだけを使ってください。

1. 対応する DMG をダウンロードして開き、ウィンドウ内で **Nomi** を **Applications** にドラッグします。
2. Applications から Nomi を開きます。macOS が **“Nomi” Not Opened** と表示したら、**Done** をクリックし、**System Settings → Privacy & Security** を開いて **Security** までスクロールし、Nomi のメッセージの横にある **Open Anyway** をクリックして確定します。macOS 15 以降では、アプリを右クリックして **Open** を選んでもこのプロンプトを通過できません（macOS 14 以前では引き続き利用できます）。

macOS が Nomi を「壊れている」と表示した場合に限り、まずインストーラーが公式の Nomi のリンクから入手したものであることを確認してから、次を実行してください。

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Gatekeeper をシステム全体で無効にしないでください。更新するには、対応する DMG をダウンロードし、Nomi を終了してから、新しい Nomi を Applications にドラッグして **Replace** を選びます。
</details>

<details>
<summary><b>Windows での初回起動</b></summary>

インストーラーには Authenticode 署名がありません。SmartScreen のプロンプトで、**More info** → **Run anyway** を選んでください。
</details>

## クイックスタート

1. **モデルを接続する。** 内蔵の APIMart を選んでキーを 1 つ貼り付けるか、自分のリレー、OpenAI 互換エンドポイント、ローカルまたはクラウドの ComfyUI を追加します。自分で設定したくない場合は、[AI に Nomi を接続してもらう](docs/integrate-with-your-agent-en.md)を Claude Code か Codex に渡してください。
2. **作りたいものを伝える。** エージェントパネルに入力するか、ストーリーボードの物語から始めます。
3. **演出して書き出す。** 気に入ったテイクを残し、タイムラインを整えて、MP4 を書き出します。

> **開示：** APIMart のリンクには紹介コードが含まれています。常に自分のキーで、プロバイダーに直接支払います。Nomi が推論をプロキシしたり再販したりすることはなく、どのプロバイダーも自分のエンドポイントに置き換えられます。

詳細：[クイックスタート](https://nomiaqm.com/en/quickstart) · [機能一覧](https://nomiaqm.com/en/features) · [モデル一覧](https://nomiaqm.com/en/models) · [プロンプト集](https://nomiaqm.com/en/prompts) · [スキル集](https://nomiaqm.com/en/skills) · [料金の透明性](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [最初のモデルを接続する（英語）](docs/guide/model-connection-en.md) · [ユーザーガイド](docs/user-guide.md) · [プロバイダー](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## スポンサー

スポンサーのおかげで、Nomi は無料かつオープンソースであり続けられます。スポンサーが既定の配置や強制ルートを買うことはありません。接続するのは自分で選んだものだけで、自分のキーを使い、直接支払います。[ここに載りたいですか？](#コミュニティ)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 単一の API で 400 以上の主要 AI モデル（Seedance、Kling、MiniMax、Nano Banana、Veo など 8,000 以上のバージョン）にアクセスでき、高同時実行・従量課金・エンドツーエンド暗号化・無料 API テストに対応しています。Nomi にはすでに任意のプロバイダーとして組み込まれており、自分の Enterprise-Shared API キーを貼り付けるだけで使えます。<b><a href="https://www.runninghub.ai/call-api?source=github">無料で API を試す →</a></b>（割引・無料テストのお問い合わせ：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>）。Nomi を支援してくれている RunningHub に感謝します！</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 動画と複数画像リファレンス生成に特化した API プラットフォームです。Seedance 2.0 / 2.5、Wan 3、MiniMax などの主要モデルに対応し、OpenAI 互換で従量課金です。Nomi にはまだ組み込みのプリセットがありません。<b>Let AI connect it for me</b> をクリックすると、Claude Code または Codex があなたのキーで接続してくれます。Nomi を支援してくれている Gway に感謝します！ <i>（Gway のリンクには紹介コードが含まれています。）</i></td>
</tr>
</table>

## できること

### ストーリーをカットに分け、1カット1行で管理

<img src="docs/assets/readme/en/storyboard.webp" alt="ストーリーボード表：1カット1行でプロンプト、モデル、長さを管理し、上部にリファレンス帯を配置" width="100%" />

ストーリーボード表は各カットを 1 行にまとめます（説明、モデル、長さ、アスペクト比を設定して一括生成）。上部の「Keep consistent across shots」帯にキャラクター・背景・小道具のリファレンスカードを固定すると、それを使うすべてのカットで参照されます。

### キャンバスとリスト：同じカットを 2 通りの見え方で

<img src="docs/assets/readme/en/canvas.webp" alt="6つのカットノードが並ぶ生成キャンバス" width="100%" />

キャンバス上で自由にノードをつなぎ、分岐し、グループ化できます。ノードを再生成しても過去のバージョンがすべて残るため、見比べてメイン画像を入れ替えられます。

<img src="docs/assets/readme/en/list.webp" alt="リスト表示：同じカットをカードで一覧表示し、Generate all を備える" width="100%" />

トップバーの「Generate」横のアイコンでリスト表示に切り替えられます。同じカットを一覧で俯瞰し、1 つ開いて拡大表示しながらその場で生成できます。

### エージェントに頼み、お金を使うタイミングは自分で決める

<img src="docs/assets/readme/en/agent.webp" alt="エージェント権限メニュー：Ask first と Auto-run" width="100%" />

エージェントは脚本とキャンバスを読み取り、カット割り、生成、タイムライン配置を行います。2 つのモードがあります。

- **Ask first**（既定）。文章の書き換えやノードの配置など、取り消せる編集はそのまま行います。生成を伴う操作や取り消せない操作の前には確認を待ちます。
- **Auto-run**。確認を挟まずすぐに生成を始めます。同じカットが連続して失敗したり、計画外の生成が必要になったりすると止まって確認を求めます。いつでも「停止」を押せます。文書内のストーリーボード計画から生成する場合は、バッチごとに 1 度確認します。このモードでも、取り消せない操作は毎回確認します。

判断に迷ったときは質問するか、実行前に計画を提示して確認を求めます。

### 生成する前に予想コストを確認

<img src="docs/assets/readme/en/price.webp" alt="送信ボタン横の予想コスト表示とツールチップ" width="100%" />

送信ボタンの横に、これから生成するカットの予想コストが表示されます（対応モデルではクレジット・人民元・米ドルを切り替え可能）。金額は APIMart の公開料金をもとにした試算であり、ジョブ完了後は APIMart の実際の請求額で記録されます。

### すでに使っている環境をそのまま接続

<img src="docs/assets/readme/en/comfyui.webp" alt="設定画面：ローカル / クラウド ComfyUI とカスタムワークフローの読み込み" width="100%" />

- **APIMart**（内蔵）：1 本のキーで主要な動画・画像・音楽モデルを利用できます。
- **任意の OpenAI 互換エンドポイント / リレー。** 新しいモデルが出たら **Let AI connect it for me** をクリックするだけで、Claude Code または Codex がエンドポイント・パラメータ・モデル ID を調べます。キーは Nomi 自身のページに貼り付け（アシスタントがキーを見ることはありません）、実テストを 1 回通して動作すればリストに追加されます。
- **ComfyUI**（ローカル、LAN、クラウド対応、キー不要）。`workflow.json`（または書き出した `workflow_api.json`）を貼り付けると、Nomi がそのマシンの `/object_info` と照合し、不足しているノードやモデルをその場で報告します。未インストールのカスタムノードが必要なワークフローは実行されません。

### さらにできること

- **サンプルモード（Sample mode）：** 先に低コストな 480p サンプル（Seedance 2.5 サンプルモードなど）で動きや構図を確認し、気に入ったらワンクリックで 1080p HD 版を生成できます。
- **レイヤー分離（Layer split）：** 生成した画像をベース画像と透過レイヤーに分解し、ホワイトボード上で個別に移動・拡大縮小・削除・加筆できます。
- **@ 参照と `/` プリセット：** プロンプト内で `@` を打つと素材を参照でき、エージェント入力欄では `/` でスキルやプロンプトプリセットを呼び出せます。
- **タイムライン：** 生成した画像・動画・音声・字幕をワンクリックでタイムラインへ送り、編集して MP4 に書き出せます。
- **自分のエージェントを持ち込む：** 内蔵 MCP サーバーにより、Claude Code、Codex、Cursor から Nomi を操作し、お持ちのエージェント契約に含まれるクレジットをそのまま活用できます。[AI に Nomi を接続してもらう](docs/integrate-with-your-agent-en.md)を参照してください。
- **すべてあなたのもの：** プロジェクトはディスク上の普通のフォルダ（キャンバス、ストーリーボード、タイムライン、生成された全ファイル、書き出し済み映像）です。アカウント不要。データフィードバックは何かを送信する前にアプリ内で通知されます。お住まいの地域によって初期状態がオンまたはオフになり、Settings → Privacy & diagnostics からいつでもオフにできます。API キー、あなたのファイル、画像、動画が収集されることはありません。

## APIMart の参考料金

以下の金額は 2026-12-07 時点で [APIMart の料金ページ](https://apimart.ai/pricing) から読み取った試算と、同ページに並記されていた「公式価格」です。料金は変動するため、ご自身のアカウントとアプリ内の見積もりが優先されます。その他の主要モデルや出典は[料金の透明性ページ](https://nomiaqm.com/en/pricing)をご覧ください。

| モデル・仕様 | APIMart 価格 | 公式価格（APIMart 料金ページ記載） |
|---|---|---|
| Kling 3.0 · 720p 無音 | $0.0672 / 秒 | $0.084 / 秒 |
| Kling 3.0 · 1080p 無音 | $0.0896 / 秒 | $0.112 / 秒 |
| Nano Banana Pro · 1K / 2K | $0.1072 / 枚 | $0.134 / 枚 |
| Nano Banana Pro · 4K | $0.192 / 枚 | $0.24 / 枚 |
| GPT Image 2（公式チャネル）· 画像出力 | $24 / 100万トークン | $30 / 100万トークン |

## コミュニティ

- 質問、ワークフロー共有、今後の予定：[GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- バグ報告と機能リクエスト：[GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- リリースノートと短いデモ：[Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat をお使いの方は、左の QR コードをスキャンしてユーザーグループに参加できます。グループの QR コードが期限切れの場合は、右のメンテナーを **TZ857886159** で追加してください。

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg" alt="Nomi ユーザーグループの WeChat QR コード" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="Nomi メンテナーの WeChat QR コード" width="180" /></a>
</p>

バグに遭遇しましたか？ コードは公開されています — エラーと[issue 修正用プロンプト](docs/guide/codex-issue-fix-prompt-en.md)を Claude Code か Codex に送れば、多くの場合は自動でパッチを作ってくれます。みんなが遭遇する問題はぜひお知らせください。メインラインに取り込みます。

## チーム向け

実際の制作ワークフローに Nomi を導入したいチーム向けに、**カスタムビルド**、**統合**、**AGPL 準拠デプロイ**、**継続的な改良**を提供します。[プロジェクトについて相談する](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — フォームは公開されているため、機密でない概要のみを記入し、認証情報、個人の連絡先、予算詳細、NDA で保護された情報は決して投稿しないでください。

## 開発者向け

Node.js 22 以上と pnpm が必要です。

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

```text
electron/    Electron main process, local runtime, storage, and model calls
src/         React + Vite + Tailwind workbench
skills/      Skill Pack v2; see docs/skill-pack-format.md
```

便利なチェック：`pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

リサーチ用ツール（Douyin / Xiaohongshu / Bilibili / X でクリエイターが語っている内容の検索）は、環境変数 `TIKHUB_API_KEY` からのみキーを読み取ります — [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md) を参照してください。

## コントリビューション

バグ報告、機能提案、ドキュメント、コードによる貢献を歓迎します。CLA への署名は不要で、貢献は AGPL-3.0-only のもとで受け入れられます。

- [バグを報告する](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [機能をリクエストする](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [質問する、アイデアを共有する](https://github.com/aqm857886159/Nomi/discussions)

## ライセンス

現行のリリースは AGPL-3.0-only でライセンスされています。Apache-2.0 で公開された過去のリリースは元のライセンスのままです。

[LICENSE](LICENSE) を参照してください。有償サービスには AGPL 準拠のカスタム開発、統合、デプロイ、トレーニング、継続的な改良が含まれる場合があります。Nomi は対応するソースコードを開示しないクローズドソース配布を行いません。
