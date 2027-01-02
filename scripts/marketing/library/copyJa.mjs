import { english } from './copyEn.mjs'

// 日本語版は一覧のみ。モデル名・メーカー名は英語版の製品表記、説明は一覧専用の日本語。
export const japanese = {
  copy: 'コピー',
  copied: 'コピーしました',
  crumbHome: 'ホーム',
  license: 'ライセンス',
  source: '出典',
  authors: '原作者',
  licenseText: 'ライセンス全文',
  changes: 'Nomiでの整理',
  viewOnGithub: 'GitHubで原ファイルを見る',
  download: 'Nomiをダウンロード',
  downloadNomi: 'Nomiをダウンロード',
  downloadBand: { title: '無料、あなたのパソコンで', body: 'オープンソース。プロジェクトも完成した動画も、手元のディスクに残ります。' },
  libraryBand: { title: 'Nomiを入れれば、全部そろっています', body: '無料、オープンソース。プロジェクトは手元のパソコンに保存されます。' },
  pictures: '画像',
  ownFilmPictures: 'Nomiが制作した映像の一場面',
  kindWord: { video: '動画', image: '画像', audio: '音声', text: '文章' },
  vendorNames: english.vendorNames,
  intents: {
    video: { text: '文章から動画', single: '画像から動画', firstlast: '開始・終了フレーム', character: '複数素材を参照', edit: '動画編集' },
    image: { text: '文章から画像', single: '画像から画像', firstlast: '開始・終了フレーム', character: '複数画像を参照', edit: '画像編集' },
    audio: { text: '楽曲生成' },
  },
  models: {
    /** カードの一文。何を入れるかは model-use.mjs が能力の項目から決める。 */
    use: {
      first: '開始フレーム',
      firstLast: '開始・終了フレーム',
      refImages: (count) => (count === 1 ? '参照画像1枚' : count ? `参照画像（最大${count}枚）` : '参照画像'),
      video: ({ write, media, videos, audios, sound, edit }) => {
        const from = [write ? '文章' : null, ...media].filter(Boolean).join('、')
        const also = [videos ? '動画' : null, audios ? '音声' : null].filter(Boolean).join('・')
        return `${from}から${sound ? '音声付きの' : ''}動画。${also ? `${also}の参照も可。` : ''}${edit ? '動画編集も可。' : ''}`
      },
      image: ({ write, images, count, edit }) => {
        if (!images) return '文章から画像。'
        const refs = count ? `参照画像（最大${count}枚）` : '参照画像'
        if (!edit) return `${write ? '文章、' : ''}${refs}から画像。`
        return `文章から画像。編集には${refs}を使用。`
      },
      audio: ({ music, audios, videos, images }) => {
        const also = [audios ? '音声' : null, videos ? '動画' : null, images ? '画像' : null].filter(Boolean).join('・')
        return `文章から${music ? '音楽' : '音声'}。${also ? `${also}の参照も可。` : ''}`
      },
    },
    name: 'モデル一覧',
    metaTitle: (count) => `Nomiで使える生成AIモデル${count}種 | 動画・画像・音楽`,
    metaDescription: (video, image, audio) => `Nomiで使える動画モデル${video}種、画像モデル${image}種、音声・音楽モデル${audio}種の一覧です。生成方法や動画の長さ、解像度、接続先を比較できます。`,
    titleLead: (count) => `${count}種の`, titleEmphasis: 'モデル',
    lede: 'モデルの詳細と比較表は英語です。',
    sections: { video: '動画モデル', image: '画像モデル', audio: '音声・音楽モデル' },
    vendorsLabel: '接続先', compareCta: '動画・画像モデルを比較（英語）',
    finder: { search: 'モデル名・メーカー・用途・15秒', label: '種類で絞り込む', all: 'すべて', empty: '該当するモデルがありません。別の言葉で試してください。', showAll: 'すべて表示' },
  },
  model: {
    seconds: (min, max) => min === max ? `${max}秒` : `${min}〜${max}秒`,
    audioShort: '音声対応',
  },
  skills: {
    path: '/skills',
    finder: { search: 'スキルを検索（絵コンテ・広告・ナレーション）', empty: '見つかりません。別の言葉で試してください。', showAll: 'クリア' },
    name: 'スキル集',
    metaTitle: (count) => `AI映像制作スキル集（${count}種）｜工程別に選べるNomi標準スキル`,
    metaDescription: (count) => `Nomiで使える${count}種の映像制作スキルを、広告・脚本・絵コンテ・世界観・カット生成・見直し・編集・仕上げの8工程で整理。標準SKILL.md形式です。`,
    titleLead: (count) => `${count}種の`,
    titleEmphasis: '制作スキル',
    lede: 'いま進めている工程から選べます。広告系スキルを先頭に配置しています。',
    adPrompts: (count) => ({ title: `広告プロンプト${count}本（英語）`, body: '商品の見せ方とカメラの動きを1本ずつ紹介。コピーしてすぐ使えます。' }),
    allStages: 'すべての工程',
    showAllCount: (count) => `すべて見る（${count}件）`,
  },
  skill: {
    metaTitle: (title, group) => `${title}｜${group}のAI映像スキル｜Nomi`,
    descriptionSuffix: (group, nomiOnly) => `「${group}」工程のスキル。${nomiOnly ? 'Nomi専用ツールと連携して動作します。' : '標準SKILL.md形式で、Nomiのエージェントや対応ツールで利用できます。'}`,
    appliesTo: '対応メディア',
    group: '工程',
    useTitle: '使い方',
    useInNomi: 'Nomiで使う',
    useInNomiBody: '作業に合わせてエージェントが自動で読み込みます。左の「スキル」一覧から開いて、この手順に沿って進めるよう指定することもできます。',
    useElsewhere: '他のツールで使う',
    useElsewhereBody: '標準のSKILL.mdパッケージです。上の「このスキルをコピー」で本体をコピーできます。参考ファイルがある場合は、フォルダーごとClaude CodeやCodexなどスキル対応ツールのディレクトリに入れてください。',
    take: 'このスキルをコピー',
    folderOnGithub: 'GitHubのフォルダー',
    useElsewhereNomiTools: 'このスキルはNomi独自のツールを呼び出すため、Nomiのデスクトップ版でのみ動作します。',
    toc: 'このページの目次',
    method: '概要と使いどころ',
    jaOverviewHeading: 'このスキルでできること',
    jaFullSpecHeading: '詳細ガイド（英語・中国語）',
    jaFullSpecBody: '詳細なプロンプトや手順の全文（SKILL.md）は、英語版または中国語版の詳細ページからそのまま確認・コピーできます。',
    jaOpenEn: '英語の詳細ページを見る',
    jaOpenZh: '中国語の詳細ページを見る',
    jaKindSkill: '制作ワークフロー・ガイド（SKILL.md）',
    preview: '仕上がりイメージ',
    previewProvenance: '公開リポジトリに掲載されている参考画像であり、Nomi上での実測結果ではありません。',
    related: '同じ工程のほかのスキル',
    refsHeading: '付属の参考資料',
    refsSelectLabel: '読む資料を選ぶ',
    refsEnglishOriginal: '英語原文',
    refsOpenDoc: 'この資料を開く',
  },
}
