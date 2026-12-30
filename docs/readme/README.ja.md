<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="../../docs/assets/readme/en/hero.webp" alt="Nomi：サブスクリプション不要のプロ品質 AI 動画キャンバス。" width="100%" />
  </a>
</p>

<h1 align="center">Nomi — サブスクリプション不要のプロ品質 AI 動画キャンバス</h1>

<p align="center">
  自分のリレー、API キー、またはローカル ComfyUI を接続。脚本から完成映像まで一箇所で完結し、支払うのは選んだモデルチャネルに対してのみ。<br />
  オープンソース（AGPL-3.0-only）、ローカルファースト、macOS と Windows に対応。
</p>

<p align="center">
  <a href="#ダウンロード"><b>ダウンロード</b></a> ·
  <a href="#できること">v0.25.0 の機能</a> ·
  <a href="#mcp-と開発者クイックスタート">MCP &amp; CLI</a> ·
  <a href="https://nomiaqm.com/en/">公式サイト</a> ·
  <a href="https://nomiaqm.com/en/features">機能一覧</a> ·
  <a href="https://nomiaqm.com/en/models">モデル一覧</a> ·
  <a href="https://nomiaqm.com/en/pricing">料金の透明性</a> ·
  <a href="https://nomiaqm.com/en/quickstart">クイックスタート</a> ·
  <a href="https://nomiaqm.com/en/docs">ドキュメント</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">リリースノート</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit ミラー</a> ·
  <a href="#コミュニティ">コミュニティ</a>
  <br />
  <a href="../../README.md">English</a> ·
  <a href="../../README.zh-CN.md">简体中文</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="最新リリース" /></a>
  <a href="../../docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/highlight-v0.25.0-1a1816" alt="v0.25.0 ハイライト" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="プラットフォーム" />
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="ライセンス" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90秒フル紹介映像を見る（01:30 · 音声付き）</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 を直接再生</a> ·
  <a href="https://nomiaqm.com/?film=1#film">中国語版（中文版）</a>（<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>）
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film">
    <img src="../../docs/assets/nomi-overview-en.gif" alt="Nomi v0.25.0 アニメーション概要：モデル料金比較、送信ボタン横のカット単位コスト予測、キャンバスワークフロー、タイムライン" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 をひと目で</b> — クリックして <a href="https://nomiaqm.com/en/?film=1#film">音声付き 90 秒フル紹介映像</a>を見るか、<a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 を直接再生</a>してください。</sub>
</p>

## 概要

- **何であるか：** デスクトップ版のプロ品質 AI 動画キャンバスです。ストーリーをカットに分け、3D カメラワークを組み、カットごとにキーフレームと動画を生成し、マルチトラックのタイムラインに並べて MP4 として書き出せます。
- **料金：** Nomi 自体は無料です。Nomi のアカウントもサブスクリプション料金も不要です。自分の API キー（BYOK）や従量課金アカウント（内蔵の APIMart など）を接続し、生成を実行する*前*に予想コストを確認でき、支払うのは選んだモデルチャネルに対してのみです。課金のたびにあなたの承認が必要で、承認した内容がそのまま送信されます。
- **120 以上のモデルと自由なルーティング：** Seedance 2.5、Kling 3.0 / 4.0、Veo 3.1、Wan 3.0、MiniMax H3 / H3 Max、MAGI-2、HappyWan、Nano Banana 3 & 2、GPT Image 2.6、Seedream 5.0 / 5.5、Suno V6 を含む 125 の内蔵モデルに対応。内蔵 APIMart、Kie.ai、Volcano Engine、ModelScope、RunningHub、任意の OpenAI 互換リレー、さらにローカルまたはクラウドの ComfyUI ワークフローの読み込みをサポートしています。
- **エージェントと MCP：** キャンバス内のエージェント編成とローカル MCP サーバーにより、Claude Code、Codex、Cursor、Claude Desktop、WorkBuddy からカット構成の作成、プロジェクトの参照、ワークフローの実行をバッチごとの承認付きで安全に行えます。
- **ローカルファーストと透明な診断：** Nomi アカウントは不要で、プロジェクト、プロンプト、暗号化された API キーはローカルディスク上に保存されます。基本的な匿名のクラッシュ・ヘルス診断は送信前にアプリ内で通知され（お住まいの地域に応じて初期状態がオンまたはオプトインになります）、**Settings → General → Privacy & diagnostics** からいつでもオフにできます。API キー、あなたのファイル、画像、動画が収集されることはありません。
- **対応プラットフォームとライセンス：** macOS（Apple Silicon と Intel）および Windows。2026-08-01 から `AGPL-3.0-only`（v0.18.1 までのリリースは `Apache-2.0` を維持）。
- **名前について：** この Nomi は AI 動画制作アプリです。nomi.ai の AI コンパニオンチャットボット Nomi とは無関係です。
- **公式サイト（nomiaqm.com）：** [機能一覧](https://nomiaqm.com/en/features) · [モデル一覧](https://nomiaqm.com/en/models) · [プロンプト集](https://nomiaqm.com/en/prompts) · [スキル集](https://nomiaqm.com/en/skills) · [料金の透明性](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [クイックスタート](https://nomiaqm.com/en/quickstart) · [ドキュメント](https://nomiaqm.com/en/docs) · [リリースノート](https://github.com/aqm857886159/Nomi/releases)（[v0.25.0](../../docs/release-notes/v0.25.0.md) · [Changelog](../../CHANGELOG.md)）

## ダウンロード

最新ビルドは [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) で公開されています — このマイルストーンの変更点は [v0.25.0 リリースノート](../../docs/release-notes/v0.25.0.md) をご覧ください。

| システム | ビルド | ダウンロード |
|---|---|---|
| macOS | Apple Silicon (`arm64`) | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel (`x64`) | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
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

1. **モデルを接続する。** 内蔵の APIMart を選んでキーを 1 つ貼り付けるか、自分のリレー、OpenAI 互換エンドポイント、ローカルまたはクラウドの ComfyUI を追加します。自分で設定したくない場合は、[AI に Nomi を接続してもらう](../../docs/integrate-with-your-agent-en.md)を Claude Code か Codex に渡してください。
2. **作りたいものを伝える。** エージェントパネルに入力するか、ストーリーボードの物語から始めます。
3. **演出して書き出す。** 気に入ったテイクを残し、タイムラインを整えて、MP4 を書き出します。

> **開示：** APIMart のリンクには紹介コードが含まれています。常に自分のキーで、プロバイダーに直接支払います。Nomi が推論をプロキシしたり再販したりすることはなく、どのプロバイダーも自分のエンドポイントに置き換えられます。

詳細：[クイックスタート](https://nomiaqm.com/en/quickstart) · [機能一覧](https://nomiaqm.com/en/features) · [モデル一覧](https://nomiaqm.com/en/models) · [プロンプト集](https://nomiaqm.com/en/prompts) · [スキル集](https://nomiaqm.com/en/skills) · [料金の透明性](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [最初のモデルを接続する（英語）](../../docs/guide/model-connection-en.md) · [ユーザーガイド](../../docs/user-guide.md) · [プロバイダー](../../docs/provider-integration.md)

## スポンサー

スポンサーのおかげで、Nomi は無料かつオープンソースであり続けられます。スポンサーが既定の配置や強制ルートを買うことはありません。接続するのは自分で選んだものだけで、自分のキーを使い、直接支払います。[ここに載りたいですか？](#コミュニティ)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/runninghub-logo-dark.png" /><img src="../../docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — 単一の API で 400 以上の主要 AI モデル（Seedance、Kling、MiniMax、Nano Banana、Veo など 8,000 以上のバージョン）にアクセスでき、高同時実行・従量課金・エンドツーエンド暗号化・無料 API テストに対応しています。Nomi にはすでに任意のプロバイダーとして組み込まれており、自分の Enterprise-Shared API キーを貼り付けるだけで使えます。<b><a href="https://www.runninghub.ai/call-api?source=github">無料で API を試す →</a></b>（割引・無料テストのお問い合わせ：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>）。Nomi を支援してくれている RunningHub に感謝します！</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/metaso-logo-dark.png" /><img src="../../docs/media/sponsors/metaso-logo-light.png" alt="Metaso" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">動画生成 API｜Metaso</a></b><br />【MiniMax H3】 8,000 基の GPU で、1 秒あたり 0.01 人民元から動画を生成できます。料金は 768p で ¥0.01/s、1080p で ¥0.016/s から。OpenAI 互換 API と ComfyUI に対応し、30 秒の動画を一度に生成できます。ローカル環境での運用よりも低コストです。<br />【HappyWan】 期間限定で 42% オフ！<br />🎁 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi 専用リンク</a></b>から登録すると、ボーナスクレジットと限定割引が受け取れます。<br /><i>Nomi にはまだ Metaso 用のプリセットがありません。OpenAI 互換のエンドポイントとして手動で追加できます。<b>Let AI connect it for me</b> をクリックすると、Claude Code または Codex があなたのキーを使って接続を設定します。Nomi にご協賛いただいた Metaso に感謝します！</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="../../docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — AI 動画と複数画像リファレンス生成に特化した API プラットフォームです。Seedance 2.0 / 2.5、Wan 3、MiniMax などの主要モデルに対応し、OpenAI 互換で従量課金です。Nomi にはまだ組み込みのプリセットがありません。<b>Let AI connect it for me</b> をクリックすると、Claude Code または Codex があなたのキーで接続してくれます。Nomi を支援してくれている Gway に感謝します！ <i>（Gway のリンクには紹介コードが含まれています。）</i></td>
</tr>
</table>

## できること

### 1. 無限ストーリーボード＆生成キャンバス

<img src="../../docs/assets/readme/en/storyboard.webp" alt="ストーリーボード表：1カット1行でプロンプト、モデル、長さを管理し、上部にリファレンス帯を配置" width="100%" />

- **構造化ストーリーボード表：** 1 カット 1 行でプロンプト、モデル、長さ、アスペクト比を管理し、上部のリファレンス帯（"Keep consistent across shots"）にキャラクター・背景・小道具のリファレンスカードを固定して、すべてのカットで一貫して参照できます。

<img src="../../docs/assets/readme/en/canvas.webp" alt="6つのカットノードが並ぶ生成キャンバス" width="100%" />

- **フレームグループ化と複数リファレンス連結：** 無限キャンバス上でカットノードを自由に配線・分岐・グループ化でき、プロンプト内で `@` によりプロジェクトアセットをインライン参照し、ノードの再生成ごとに過去のテイクをすべてバージョン履歴に保持できます。

<img src="../../docs/assets/readme/en/list.webp" alt="リスト表示：同じカットをカードで一覧表示し、Generate all を備える" width="100%" />

- **キャンバス表示とリスト表示を同期：** **Generate** 横のアイコンをワンクリックするだけで、空間的な配線キャンバスとカード一覧のリスト表示をシームレスに切り替えられます。

<img src="../../docs/assets/readme/en/price.webp" alt="送信ボタン横の予想コスト表示とツールチップ" width="100%" />

- **支払う*前*のコスト予測とサンプルモード：** 送信ボタン横に対応 APIMart モデルの実行前見積もりを表示します（クレジット・人民元・米ドルを切り替え可能。課金のたびにあなたの承認が必要で、承認した内容がそのまま送信されます）。さらに **サンプルモード（Sample Mode）**（`Seedance 2.5` サンプルモードなど）を使えば、低コストな 480p ドラフトで試してからワンクリックで 1080p HD にアップグレードできます。

<img src="../../docs/assets/readme/en/agent.webp" alt="エージェント権限メニュー：Ask first と Auto-run" width="100%" />

- **明示的な支出権限：** 内蔵エージェントのお金の使い方を 2 つのモードから選べます。
  - **Ask first**（既定）。文章の書き換えやノードの配置など、取り消せる編集はそのまま行います。生成を伴う操作や取り消せない操作の前には確認を待ちます。
  - **Auto-run**。確認を挟まずすぐに生成を始めます。同じカットが連続して失敗したり、計画外の生成が必要になったりすると止まって確認を求めます。いつでも「停止」を押せます。文書内のストーリーボード計画から生成する場合は、バッチごとに 1 度確認します。このモードでも、取り消せない操作は毎回確認します。

### 2. BYOK / 従量課金による 120 以上の動画・画像・音声モデル

<img src="../../docs/assets/readme/en/comfyui.webp" alt="設定画面：ローカル / クラウド ComfyUI とカスタムワークフローの読み込み" width="100%" />

- **動画・画像・音声の 125 モデルを内蔵：** **Seedance 2.5**、**Kling 3.0 / 4.0**、**Veo 3.1**、**Wan 3.0**、**MiniMax H3 / H3 Max**、**MAGI-2**、**HappyWan**、**Nano Banana 3 & 2**、**GPT Image 2.6**、**Seedream 5.0 / 5.5**、**Suno V6** を含む主要モデルを網羅。
- **任意のチャネルとカスタムエンドポイント：** 内蔵の APIMart、Kie.ai、Volcano Engine、ModelScope、RunningHub に加え、任意の OpenAI 互換リレーに対応。**Let AI connect it for me** をクリックすれば、Claude Code または Codex がエンドポイントとパラメータ仕様を調べ、あなた自身は Nomi のウィンドウ内にキーを貼り付けるだけで接続できます。
- **ローカル / クラウド ComfyUI ワークフロー読み込み：** キー不要で標準の `workflow.json` または書き出した `workflow_api.json` を貼り付けられます。Nomi は実行前に接続先ホストの `/object_info` と照合してノードやチェックポイントを検証します。
- すべての詳細は [モデル一覧](https://nomiaqm.com/en/models)、[料金の透明性](https://nomiaqm.com/en/pricing)、[プロンプト集](https://nomiaqm.com/en/prompts)をご覧ください。

### 3. 3D-BOX ディレクター＆レイヤー分離

- **3D-BOX ディレクター（`director` ノード）：** 3D ビューポート内でキャラクター、小道具、ライト、カメラを配置し、キーフレーム / ウェイポイントによるカメラ移動パスや実測されたショットサイズ・カメラワークを設定できます。生成した 3D-BOX プレビズ出力は、構図や動きのリファレンスとして直接アタッチできます（`create_staging_reference` / `create_camera_move`）。
- **レイヤー分離（Layer Split）：** 生成済み画像（`Seedream 5.5` レイヤー分離）をベースレイヤーと独立した透過レイヤーに分解し、内蔵ホワイトボード上でレイヤーごとの移動、角からの拡大縮小、削除、加筆を行えます。

### 4. 本格的なマルチトラックタイムライン＆ MP4 書き出し

- **マルチトラック編集：** 承認したフレーム、動画クリップ、音声、字幕をワンクリックでタイムライン（`image`、`video`、`audio`、字幕トラック）へ送れます。
- **音声波形と自動アスペクト比：** ±10 秒スキップでスクラブし、字幕行をクリックしてピーク波形上の該当位置へシークできます。最初に追加した縦長または正方形クリップに合わせて `9:16` / `1:1` フレームへ自動調整し、プロジェクトの `exports/` ディレクトリへローカル MP4 を直接書き出します。

### 5. MCP とエージェント編成

- **内蔵エージェント＋スラッシュチップ：** エージェント入力欄で `/` を入力してスキルやプロンプトプリセットを添付できます。フレーム検査を実行できない場合は、無言で合格扱いするのではなく、正直に `Not checked`（未検査）の検証通知を表示します。
- **外部 MCP サーバー：** **Claude Code**、**Codex**、**Cursor**、**Claude Desktop**、**WorkBuddy** からプロジェクトの作成、脚本 / ストーリーボード / キャンバスの編集、メディアの確認、ワークフローの実行が可能で、予算承認、カット単位の課金確認、最終書き出しは Nomi 側のゲートで安全に保護されます。

## Nomi とクラウドサブスクリプション型プラットフォームの比較

*`2026-12-10` 時点の構造比較スナップショットです。*

| 比較項目 | Nomi（ローカルデスクトップ） | クラウドサブスク型 AI 動画プラットフォーム |
|---|---|---|
| **料金モデル** | デスクトップアプリ無料（サブスク `$0`）＋ BYOK またはチャネル直接の従量課金。送信前に事前コスト予測を表示 | 月額プラットフォームサブスクおよび/またはプラットフォームのポイント上乗せ |
| **プロジェクト保存先** | ディスク上の通常のローカルフォルダ（脚本、ストーリーボード、キャンバス、素材、書き出しファイル） | クラウドアカウントとプラットフォームのワークスペースにロックイン |
| **モデルとパイプラインの自由度** | 125 以上の内蔵モデル＋ OpenAI 互換リレー＋ローカル / クラウド ComfyUI ワークフロー読み込み | プラットフォームが選定したモデルのみ |
| **外部エージェント操作（MCP）** | Claude Code、Codex、Cursor、Claude Desktop、WorkBuddy 向けのネイティブ MCP サーバー | 閉じた Web UI |
| **タイムライン＆ MP4 書き出し** | 内蔵マルチトラックタイムライン（動画、画像、音声波形、字幕）＆ローカル MP4 書き出し | プランにより制限あり（尺の上限、透かし、解像度制限など） |
| **ソースとライセンス** | オープンソース（`AGPL-3.0-only`） | クローズドソースの商用 SaaS |

*自分の API キー経由で呼び出すクラウド推論の料金は設定したプロバイダーから請求されます。Nomi 自体がサブスク料金や生成ごとの手数料を課すことはありません。*

## MCP と開発者クイックスタート

Nomi 内からワンクリックで外部 AI コーディングアシスタントを接続できます：**Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections**（**Claude Code**、**Codex**、**Cursor**、**Claude Desktop**、**WorkBuddy** に対応し、既存設定を `.nomi-backup` に自動バックアップしたうえで他の MCP サーバーも保持します）。

```bash
# 1. Nomi の「Settings → Automation & permissions → External AI assistants (MCP protocol)」から接続し、
#    Claude Code を再起動してからライブ MCP ハンドシェイクを確認します：
claude mcp list

# 2. ソースチェックアウトから使える任意の素の Node CLI（読み取り＋生成）：
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

その他の MCP ホスト（Cline や Windsurf など）では、同じ画面の **Generic MCP client setup** を開いてお使いの環境向けの正確な設定形式をコピーしてください：

```json
{
  "mcpServers": {
    "nomi": {
      "command": "<Nomi Helper path>",
      "args": ["<mcpNodeLauncher.js path>"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NOMI_MCP_STDIO": "1"
      }
    }
  }
}
```

> **このスニペットを手入力せず、必ず Nomi からコピーしてください：** Nomi は対応ホストごとにマシン署名済みの `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF` エントリを生成するため、API キーを露出させることなく信頼できるアシスタントを安全に実行できます。

関連リンク：[クイックスタート](https://nomiaqm.com/en/quickstart) · [スキル集](https://nomiaqm.com/en/skills) · [ドキュメント](https://nomiaqm.com/en/docs) · [MCP クライアント接続ガイド](https://nomiaqm.com/en/docs/mcp/connect-clients) · [モデル一覧](https://nomiaqm.com/en/models) · [CLI + MCP ガイド](../../docs/guide/capability-core-cli-mcp.md) · [AI に Nomi を接続してもらう](../../docs/integrate-with-your-agent-en.md)。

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

QR コードをスキャンして WeChat のユーザーグループに参加できます（グループの QR コードが期限切れの間はメンテナーの QR コードが表示されます。**TZ857886159** を追加するとグループに招待します）。

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="Nomi ユーザーグループの WeChat QR コード" width="200" />
</p>

バグに遭遇しましたか？ コードは公開されています — エラーと[issue 修正用プロンプト](../../docs/guide/codex-issue-fix-prompt-en.md)を Claude Code か Codex に送れば、多くの場合は自動でパッチを作ってくれます。みんなが遭遇する問題はぜひお知らせください。メインラインに取り込みます。

## チーム向け

実際の制作ワークフローに Nomi を導入したいチーム向けに、**カスタムビルド**、**統合**、**AGPL 準拠デプロイ**、**継続的な改良**を提供します。[プロジェクトについて相談する](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — フォームは公開されているため、機密でない概要のみを記入し、認証情報、個人の連絡先、予算詳細、NDA で保護された情報は決して投稿しないでください。

## 開発者向け

Node.js 24.15 以上と pnpm が必要です。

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

リサーチ用ツール（Douyin / Xiaohongshu / Bilibili / X でクリエイターが語っている内容の検索）は、環境変数 `TIKHUB_API_KEY` からのみキーを読み取ります — [`docs/research/tikhub-api-notes.md`](../../docs/research/tikhub-api-notes.md) を参照してください。

## コントリビューション

バグ報告、機能提案、ドキュメント、コードによる貢献を歓迎します。CLA への署名は不要で、貢献は AGPL-3.0-only のもとで受け入れられます。

- [バグを報告する](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [機能をリクエストする](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [質問する、アイデアを共有する](https://github.com/aqm857886159/Nomi/discussions)

## ライセンス

現行のリリースは AGPL-3.0-only でライセンスされています。Apache-2.0 で公開された過去のリリースは元のライセンスのままです。

[LICENSE](../../LICENSE) を参照してください。有償サービスには AGPL 準拠のカスタム開発、統合、デプロイ、トレーニング、継続的な改良が含まれる場合があります。Nomi は対応するソースコードを開示しないクローズドソース配布を行いません。
