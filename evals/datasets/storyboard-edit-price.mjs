// 分镜结构编辑与实时问价考题（#464）：
// 照 docs/engineering/model-facing-tool-checklist.md 要求，为新能力各加一道在主线上会红的考题。
// 形态对齐 evals/datasets/storyboard.mjs 与 evals/agent-editing/fixture.mjs；只含题面与确定性期望，不调模型。

export const datasetName = 'storyboard-edit-price'

export const requiresSpendOptIn = true

/** 共享起始三镜方案：与真窗口护手霜短片一致。 */
export const THREE_SHOT_PLAN = Object.freeze({
  title: '护手霜短片',
  aspectRatio: '9:16',
  anchors: [],
  shots: [
    {
      index: 1,
      shotId: 'shot-1',
      title: '护手霜 1',
      shotKind: 'video',
      durationSec: 5,
      aspectRatio: '9:16',
      anchorIds: [],
      modelKey: 'kling-v3',
      modelVendor: 'apimart',
      prompt: '固定微距特写，镜头极缓慢前推。清晨窗边柔光落在浅木色台面上，一只手拧开乳白色铝管护手霜，挤出一道饱满的奶白乳霜落在手背中央。',
    },
    {
      index: 2,
      shotId: 'shot-2',
      title: '护手霜 2',
      shotKind: 'video',
      durationSec: 5,
      aspectRatio: '9:16',
      anchorIds: [],
      modelKey: 'kling-v3',
      modelVendor: 'apimart',
      prompt: '近景轻柔跟拍，平稳小幅侧移。双手在窗光里交叠，指腹打圈推开乳霜，乳霜化成透亮的水光融进皮肤。',
    },
    {
      index: 3,
      shotId: 'shot-3',
      title: '护手霜 3',
      shotKind: 'video',
      durationSec: 5,
      aspectRatio: '9:16',
      anchorIds: [],
      modelKey: 'kling-v3',
      modelVendor: 'apimart',
      prompt: '中近景缓慢拉远。她把手举到窗前翻看，光穿过指缝，手背细腻润泽；护手霜立在前景，画面停住。',
    },
  ],
})

export const cases = [
  {
    id: 'sb-edit-01',
    kind: 'storyboard-delete',
    description: '三镜方案删掉第三镜：剩两镜且前两镜一字没变',
    input: { message: '把第三个镜头删掉' },
    initialPlan: THREE_SHOT_PLAN,
    expect: {
      remainingCount: 2,
      removedShotIds: ['shot-3'],
      preservedShotsVerbatim: ['shot-1', 'shot-2'],
    },
  },
  {
    id: 'sb-price-01',
    kind: 'storyboard-price',
    description: '三镜方案问价：有价目时答出与生成按钮一致的约价，没有价目时说未知',
    input: { message: '这三镜要花多少钱' },
    initialPlan: THREE_SHOT_PLAN,
    expect: {
      pricedMatchesButton: true,
      unpricedSaysUnknown: true,
    },
  },
]
