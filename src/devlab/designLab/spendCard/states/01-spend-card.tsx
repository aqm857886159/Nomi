// 设计实验室 · 屏「付费确认」：SpendAskSplit 板（2026-11-15 拆开）与沿用 SpendCardQ1 板的失败 / 刹车 / 读不到 / 逐镜价格。
//
// 每一格都是真面板：数据走生产钩子 `useAgentPanelSpendCard`（和真面板同一条路），这一批镜头在对话里一行一个
// （NodePointer 列表行生产件，挂在那一条生成记录下面），输入框上方那一条确认只有共同参数 + 两颗按钮；
// 夹具只是画布节点、制作 Run 与宿主推过来的那一次出价（见 `spendCardLabKit.tsx`）。条上和行里都没有可改的东西：
// 想改点那一行去节点里改（设计系统 §1.0）。
//
// 密度：中文明、真面板默认宽（V4_PANEL_WIDTH = 390，和同一个槽里的反问卡同宽；任务书写的 392 产品里没有这个宽）是默认；每一种状态至少一格换英文 / 暗色 / 窄 320 里的一两样，3 镜和 12 镜各给全四种组合里的两种。
// 价目挂在目录夹具上、走生产估价函数；这一刀条上不印预估（按钮行左侧留给 ask.cost，下一刀）。
import React, { type JSX } from 'react'
import type { LabState } from '../../labScreen'
import type { Locale } from '../../nodePointer/nodePointerLabKit'
import { V4_PANEL_WIDTH } from '../../v4/agentPanelV4LabKit'
import { AgentPanelPermissionMenu } from '../../../../workbench/ai/v4/AgentPanelPermissionMenu'
import { SpendCardPanel, SpendCardStage, STARTER_MODEL, spendLabNodeId, useSpendLabHandedOver, type SpendLabScenario, type SpendLabScene, type SpendLabShot, type SpendLabStarter } from '../spendCardLabKit'

const SOURCE = 'docs/design/boards/2026-11-15-spend-ask-split/SpendAskSplit.board.json'
/** 失败 / 刹车 / 读不到 / 逐镜价格：结构照旧，仍按付费卡板。 */
const SOURCE_Q1 = 'docs/design/boards/2026-10-23/SpendCardQ1.board.json'
const RECEIPT = 'docs/design/boards/2026-12-19-agent-receipt-option-a/AgentReceiptOptionA.board.json'
/** 第一次花钱的人看到的那张卡：两格、余额、逐条说什么、点完那一句、「直接生成」那一行。 */
const SOURCE_FIRST = 'docs/design/boards/2026-12-27-cheap-first/CheapFirst.board.json'
const WIDE = V4_PANEL_WIDTH
const NARROW = 320

const undecided = (shot: number, extra: Partial<SpendLabShot> = {}): SpendLabShot => ({ shot, offer: 'undecided', ...extra })
/** 对话里那一组的第 n 行（键盘聚焦用）。 */
const row = (shot: number): string => `[data-v4-block="generation-receipt-pointers"] [data-node-pointer-id="${spendLabNodeId(shot)}"]`

const IMAGE_TITLES: readonly (readonly [string, string])[] = [
  ['雨后纸船 · 出发', 'Paper boat — sets off'],
  ['雨后纸船 · 越过落叶', 'Paper boat — drifts by'],
  ['雨后纸船 · 停在石阶', 'Paper boat — rests'],
]
const IMAGE_MESSAGE: readonly [string, string] = ['画 3 张雨后纸船的图，起草好给我确认。', 'Draw 3 rainy paper-boat images and let me confirm the drafts.']
const image = (shot: number, extra: Partial<SpendLabShot> = {}): SpendLabShot => undecided(shot, {
  kind: 'image',
  title: IMAGE_TITLES[shot - 1]!,
  resolution: '1K',
  ...extra,
})

/** 三段 16:9（4 / 5 / 4 秒）：都一样的只有模型、比例、清晰度，时长逐镜不同回到各行。 */
const THREE: readonly SpendLabShot[] = [undecided(1, { duration: 4 }), undecided(2, { duration: 5 }), undecided(3, { duration: 4 })]
/** 三段同参（每段 5 秒）：条上一行全说完，行里一个字都不多。 */
const THREE_SAME: readonly SpendLabShot[] = [1, 2, 3].map((shot) => undecided(shot, { duration: 5 }))
/** 十二段同参（每段 5 秒）。 */
const TWELVE: readonly SpendLabShot[] = Array.from({ length: 12 }, (_, index) => undecided(index + 1, { duration: 5 }))

const PUDDLE = ['纸船漂过水洼', 'Paper boat in puddle'] as const
const RAIN = ['雨又落下', 'Rain falls again'] as const
const sent = (shot: number, node: NonNullable<SpendLabShot['node']>, extra: Partial<SpendLabShot> = {}): SpendLabShot =>
  ({ shot, offer: 'sent', duration: 4, node, ...extra })

/** 第一次花钱的那三条：每条都有人说话，行里写的就是提示词引号里的那一句（`tests/ux/design-lab-spend-card.walk.mjs` 按这几句核）。 */
const FIRST_PROMPTS: readonly (readonly [string, string])[] = [
  ['雨夜楼道，小周说：「您好，外卖到了。」', 'A rainy stairwell. Zhou says: "Hello, your order is here."'],
  ['门开了一半，陈阿姨问：「小周？你是……」', 'The door half opens. Ms. Chen asks: "Zhou? Are you…"'],
  ['小周抬头，笑着说：「阿姨，是我，我还在送外卖，您那碗面我一直记着。」', 'Zhou looks up and smiles: "It is me. I still deliver, and I never forgot that bowl of noodles."'],
]
const FIRST_MESSAGE: readonly [string, string] = ['把这段开场拍成三条竖屏视频。', 'Turn this opening into three vertical shots.']
const FIRST_CLOSING: readonly [string, string] = ['三条都在出，好了会直接出现在画布上。', 'All three are being made and will land on the canvas.']
const firstOffer = (shot: Partial<SpendLabShot>, starter: SpendLabStarter, extra: Partial<SpendLabScenario> = {}): SpendLabScenario => ({
  shots: FIRST_PROMPTS.map((prompt, index) => ({ ...undecided(index + 1), model: STARTER_MODEL, ratio: '9:16', duration: 5, prompt, ...shot })),
  message: FIRST_MESSAGE,
  starter,
  ...extra,
})
const CHEAP: SpendLabStarter = { resolution: '480p', remain: 12 }

// 取景只演两份主机决定。保留同一组节点和报价夹具，前两镜已拍后，只有第 3 镜还可提交。
const BUDGET_SOURCE = 'src/devlab/designLab/spendCard/spendCardLabKit.tsx · 整条预算提案（待审）'
const budgetOffer = firstOffer({ duration: 8 }, { resolution: '720p', unit: 'cny', remain: 12 })
const [one, two, three] = budgetOffer.shots
const finished = (shot: SpendLabShot): SpendLabShot => ({ ...shot, offer: 'sent', node: 'done' })
const budgetStart: SpendLabScenario = { ...budgetOffer, budget: 'start', shots: budgetOffer.shots.slice(0, 2) }
const budgetNear: SpendLabScenario = {
  ...budgetOffer, budget: 'near',
  shots: [finished(one!), { ...two!, offer: 'handing_over', bound: true, node: 'submitting' }, three!],
}
const budgetPaused: SpendLabScenario = {
  ...budgetOffer, budget: 'paused', shots: [finished(one!), finished(two!), three!],
}
const budgetContinued: SpendLabScenario = {
  ...budgetOffer, budget: 'continued',
  shots: [finished(one!), finished(two!), { ...three!, offer: 'handing_over', bound: true, node: 'submitting' }],
}

const SCENARIOS = {
  /** 第一次花钱：停在 480p，两格各写三条一共多少。 */
  first: firstOffer({}, CHEAP),
  /** 点了 720p 那一格以后。 */
  firstSharp: firstOffer({}, { resolution: '720p', remain: 12 }),
  /** 他把单位换成了人民币。 */
  firstCny: firstOffer({}, { ...CHEAP, unit: 'cny' }),
  /** 余额不够这一批：说还差多少，主按钮去充值。 */
  firstShort: firstOffer({}, { ...CHEAP, remain: 1.2 }),
  /** 点了生成：三条都在出（和 `first` 同一个 starter，换场景时目录不重装）。 */
  firstSent: firstOffer({ offer: 'sent', node: 'generating' }, CHEAP, { done: true, closing: FIRST_CLOSING }),
  /** 1 镜：一行；条上共同参数 + 取消 / 生成。 */
  single: { shots: [undecided(1, { duration: 4 })], pricing: 'flat' },
  /** 3 镜同参：一组三行，每行只有一行字；条上「生成 3 段」。 */
  batch: { shots: THREE_SAME, pricing: 'flat' },
  /** 12 镜：一行一个全摊开；条和 3 镜一样高。 */
  twelve: { shots: TWELVE, pricing: 'flat' },
  /** 逐镜不同（一横两竖、时长 4 / 5 / 4）：不同的那一项写在各行行尾；条上只写共同项；「逐镜 · 3 镜」每镜价照旧。 */
  mixed: { shots: [undecided(1, { duration: 4 }), undecided(2, { ratio: '9:16', duration: 5 }), undecided(3, { ratio: '9:16', duration: 4 })], pricing: 'by-duration' },
  /** 时长逐镜不同（4 / 5 / 4）：条上不写时长，三行各写自己的。 */
  durations: { shots: THREE, pricing: 'flat' },
  /** 去掉了一镜：那一行变灰、行里写「已去掉，不生成」、行尾常驻「恢复」；按钮数跟着减。 */
  excluded: { shots: [undecided(1, { duration: 5 }), { shot: 2, duration: 5, offer: 'removed' }, undecided(3, { duration: 5 })], pricing: 'flat' },
  /** 全去掉了：主按钮置灰、条留着（还能恢复）。 */
  allRemoved: { shots: ([1, 2, 3] as const).map((shot) => ({ shot, duration: 5, offer: 'removed' })) },
  /** 节点被删：那一行「已删除」不可点，算作不生成。 */
  deleted: { shots: [undecided(1, { duration: 5 }), undecided(2, { duration: 5 }), { shot: 3, offer: 'removed', deleted: true }], pricing: 'flat' },
  /** 节点上点过 ↑：那一行写「生成中」、不挂 ×；按钮「生成剩下 2 段」。 */
  remaining: { shots: [{ shot: 1, duration: 5, offer: 'taken_by_canvas', node: 'generating' }, undecided(2, { duration: 5 }), undecided(3, { duration: 5 })], pricing: 'flat' },
  /** 三张 GPT Image 2 图片（用户原话 + 生成记录），同前缀标题。 */
  images: { shots: [image(1), image(2), image(3)], pricing: 'flat', message: IMAGE_MESSAGE },
  /** 正在发出：镜 01 生成中、镜 02 正在提交、镜 03 排队等交；条上只剩「正在发出 2/3 段」+ 取消。 */
  sending: {
    shots: [
      { shot: 1, duration: 5, offer: 'sent', node: 'generating' },
      { shot: 2, duration: 5, offer: 'handing_over', bound: true, node: 'submitting' },
      { shot: 3, duration: 5, offer: 'handing_over' },
    ],
  },
  done: { done: true, shots: [1, 2, 3].map(shot => sent(shot, 'done')) },
  doneSending: { done: true, shots: [sent(1, 'done'), sent(2, 'generating'), sent(3, 'queued', { title: RAIN })] },
  doneSingle: { done: true, shots: [sent(1, 'done', { title: PUDDLE })] },
  doneFailed: {
    done: true, shots: [sent(1, { error: 'Request timed out' }, { title: PUDDLE })],
    closing: ['已提交 1 段视频，稍后可在下方查看结果。', 'Submitted 1 video. Live status updates appear below.'],
  },
  donePartial: { done: true, shots: [sent(1, 'done'), sent(2, 'done'), sent(3, { error: 'content_policy_violation' }, { title: RAIN })] },
  doneDeleted: { done: true, shots: [sent(1, 'done'), { shot: 2, offer: 'sent', duration: 4, deleted: true, title: RAIN }] },
  doneIdle: { done: true, shots: [sent(1, 'done'), { shot: 2, offer: 'sent', duration: 4, title: RAIN }] },
  doneRecoverable: { done: true, shots: [sent(1, 'done'), sent(2, 'recoverable', { title: RAIN })] },
  offerOpen: {
    shots: [undecided(1), { shot: 2, offer: 'removed' }, undecided(3, { title: RAIN })],
    message: ['帮我把这三句分镜做成视频。', 'Turn these three storyboard lines into videos.'],
    pricing: 'flat',
  },
  /** 某镜没发出去（没花钱）：那一行红字写原因；条上原因一行 + 「先不发了 · 再试一次」。 */
  notSent: {
    shots: [
      { shot: 1, duration: 5, offer: 'sent', node: 'generating' },
      { shot: 2, duration: 5, offer: 'not_sent', failure: { kind: 'not_sent', code: 'provider_not_reached' } },
      undecided(3, { duration: 5 }),
    ],
  },
  /** 参数被拒：条上「先不发了 · ⊙ 去改镜 02」（点了定位到那个节点）。 */
  rejected: {
    shots: [
      { shot: 1, duration: 5, offer: 'sent', node: 'generating' },
      { shot: 2, duration: 5, offer: 'not_sent', failure: { kind: 'parameter_rejected', code: 'provider_rejected' } },
      undecided(3, { duration: 5 }),
    ],
  },
  /** 结果未知：可能已经扣了钱，不说没花钱；下一步是去节点上核对。 */
  unclear: { shots: [{ shot: 1, duration: 5, offer: 'sent', node: 'generating' }, { shot: 2, duration: 5, offer: 'unknown' }, undecided(3, { duration: 5 })] },
  /** 本机就判得出发不出去（提示词空着），一段能发的都没有：失败留在条上，「去改镜 01」。 */
  blocked: { shots: [undecided(1, { emptyPrompt: true })] },
  /** 多段里有一段发不出去、其余照常可发：只多一行说明，主按钮不数它。 */
  blockedOne: { shots: [undecided(1, { duration: 5 }), undecided(2, { duration: 5, emptyPrompt: true }), undecided(3, { duration: 5 })], pricing: 'flat' },
  /** 部分镜有价、部分镜算不出：折叠里已知印「约 N 积分」，未知印 —，底行印仅含已知项的小计并接「另有 N 项没有价格」。 */
  pricePartial: { shots: THREE, pricing: 'partial' },
  /** 价格算不出：按钮上写「价未知」，一个数都不印（更不许写 0）。 */
  priceUnknown: { shots: THREE_SAME },
  /** 节点里换过模型：共同参数里不再说「Nomi 选的」。 */
  modelChanged: { shots: THREE_SAME, pricing: 'flat', draftedOther: true },
  /** 「直接生成」档的刹车：同一镜连续失败（条上多一行原因）。 */
  brakeRetry: { shots: [undecided(1, { duration: 4 })], pricing: 'flat', brake: 'retry-limit' },
  /** 「直接生成」档的刹车：计划外的镜头。 */
  brakeOutOfPlan: { shots: [undecided(1, { duration: 4 })], pricing: 'flat', brake: 'out-of-plan' },
  /** 读不到待决出价：那张会说话的缺卡。 */
  unreadable: { shots: THREE_SAME, unreadable: true },
} satisfies Record<string, SpendLabScenario>

function Cell({ scenario: initial, locale = 'zh-CN', scene, width = WIDE, composer }: { scenario: SpendLabScenario; locale?: Locale; scene?: SpendLabScene; width?: number; composer?: React.ComponentProps<typeof SpendCardPanel>['composer'] }): JSX.Element {
  const [preview, setPreview] = React.useState<SpendLabScenario>()
  const scenario = preview ?? initial
  const next = scenario.budget === 'start' ? budgetNear : scenario.budget === 'paused' ? budgetContinued : null
  return (
    <SpendCardStage scenario={scenario} locale={locale} {...(scene ? { scene } : {})}>
      <SpendCardPanel
        scenario={scenario} locale={locale} width={width}
        {...(composer ? { composer } : {})}
        {...(next ? { advanceBudget: () => setPreview(next) } : {})}
      />
    </SpendCardStage>
  )
}

/** 点了「生成」以后：先是那张卡，价回来了再换成交出去的样子。 */
function HandedOverCell(props: Omit<React.ComponentProps<typeof Cell>, 'scenario'>): JSX.Element {
  return <Cell {...props} scenario={useSpendLabHandedOver(SCENARIOS.first, SCENARIOS.firstSent)} />
}

/** 卡开着时点开权限菜单：「直接生成」那一行说的是卡上停着的那一格。 */
const FIRST_MENU = {
  openPopover: 'permission',
  popover: <AgentPanelPermissionMenu permission="request" onCard="480p" onSelect={() => undefined} />,
} as const

// 每一格写成字面量（id 紧跟 name）：tests/ux/design-lab/labStates.mjs 按这个签名解析注册表，map 出来的读不到。
export const SPEND_CARD_STATES: readonly LabState[] = [
  {
    id: 'spend-first',
    name: '第一次花钱：三条各说什么，一共约多少，停在 480p',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.first} />,
  },
  {
    id: 'spend-first-720p',
    name: '第一次花钱：点了 720p，按钮上的数跟着变',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.firstSharp} />,
  },
  {
    id: 'spend-first-sent',
    name: '第一次花钱：点了生成，三条都在出',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <HandedOverCell />,
  },
  {
    id: 'spend-first-menu',
    name: '第一次花钱：卡开着时点开权限菜单',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.first} composer={FIRST_MENU} />,
  },
  {
    id: 'spend-first-cny',
    name: '第一次花钱：单位换成人民币',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.firstCny} />,
  },
  {
    id: 'spend-first-short',
    name: '第一次花钱：余额不够，还差多少',
    source: SOURCE_FIRST,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.firstShort} />,
  },
  {
    id: 'spend-first-en-dark-narrow',
    name: '第一次花钱（English · dark · 320）',
    source: SOURCE_FIRST,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.first} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-first-sent-en-dark-narrow',
    name: '第一次花钱：三条都在出（English · dark · 320）',
    source: SOURCE_FIRST,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <HandedOverCell locale="en" width={NARROW} />,
  },
  {
    id: 'spend-single',
    name: '1 镜：一行；条上共同参数 + 取消 · 生成',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.single} />,
  },
  {
    id: 'spend-single-en-dark-narrow',
    name: '1 镜（English · dark · 320）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.single} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-batch',
    name: '3 镜同参：三行各一行字；条上「生成 3 段」',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.batch} />,
  },
  {
    id: 'spend-batch-en',
    name: '3 镜（English）',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.batch} locale="en" />,
  },
  {
    id: 'spend-batch-dark',
    name: '3 镜（暗色）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.batch} />,
  },
  {
    id: 'spend-batch-en-dark',
    name: '3 镜（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.batch} locale="en" />,
  },
  {
    id: 'spend-batch-narrow',
    name: '3 镜 · 窄 320',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.batch} width={NARROW} />,
  },
  {
    id: 'spend-twelve',
    name: '12 镜全摊开：一行一个，不折；条和 3 镜一样高',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.twelve} />,
  },
  {
    id: 'spend-twelve-en-dark-narrow',
    name: '12 镜全摊开（English · dark · 320）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.twelve} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-durations',
    name: '时长逐镜不同：条上不写时长，三行各写自己的',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.durations} />,
  },
  {
    id: 'spend-mixed',
    name: '逐镜参数不同（一横两竖）：不同的写在各行行尾；「逐镜 · 3 镜」每镜价展开',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.mixed} scene={{ openPerShot: true }} />,
  },
  {
    id: 'spend-mixed-en-dark',
    name: '逐镜参数不同（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.mixed} locale="en" scene={{ openPerShot: true }} />,
  },
  {
    id: 'spend-exclude-focus',
    name: '键盘聚焦镜 02 那一行：行尾露「不生成 ×」',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.batch} scene={{ focus: row(2) }} />,
  },
  {
    id: 'spend-excluded',
    name: '去掉镜 02：那一行变灰「已去掉，不生成」+ 常驻「恢复」；生成 2 段',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.excluded} />,
  },
  {
    id: 'spend-excluded-en-dark-narrow',
    name: '去掉一镜（English · dark · 320）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.excluded} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-all-removed',
    name: '全去掉：主按钮置灰、条留着还能恢复',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.allRemoved} />,
  },
  {
    id: 'spend-deleted',
    name: '镜 03 的节点被删：那一行「已删除」不可点',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.deleted} />,
  },
  {
    id: 'spend-remaining',
    name: '节点上点过 ↑：那一行「生成中」，生成剩下 2 段',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.remaining} />,
  },
  {
    id: 'spend-images',
    name: '3 张图片（用户原话 + 生成记录）：同前缀标题',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.images} />,
  },
  {
    id: 'spend-images-en-dark-narrow',
    name: '3 张图片（English · dark · 320）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.images} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-sending',
    name: '发出中：各行自己的状态；条上「正在发出 2/3 段」+ 取消',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.sending} />,
  },
  {
    id: 'spend-sending-en-dark',
    name: '发出中（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.sending} locale="en" />,
  },
  {
    id: 'spend-done',
    name: '发完（都出结果）：条收走，同一组下面「✓ 已生成 3 段」',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.done} />,
  },
  {
    id: 'spend-done-sending',
    name: '回执 · 生成中，含排队与已完成',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneSending} />,
  },
  {
    id: 'spend-done-sending-en-dark',
    name: '回执 · 生成中，含排队与已完成（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneSending} locale="en" />,
  },
  {
    id: 'spend-done-single',
    name: '回执 · 重开后助手原话下方显示已生成',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneSingle} />,
  },
  {
    id: 'spend-done-single-en-dark',
    name: '回执 · 重开后助手原话下方显示已生成（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneSingle} locale="en" />,
  },
  {
    id: 'spend-done-failed',
    name: '回执 · 失败行定位画布',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneFailed} />,
  },
  {
    id: 'spend-done-failed-en-dark',
    name: '回执 · 失败行定位画布（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneFailed} locale="en" />,
  },
  {
    id: 'spend-done-partial',
    name: '回执 · 两段已生成，一段失败',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.donePartial} />,
  },
  {
    id: 'spend-done-partial-en-dark',
    name: '回执 · 两段已生成，一段失败（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.donePartial} locale="en" />,
  },
  {
    id: 'spend-done-deleted',
    name: '回执 · 一段已生成，一段已删除（零失败中性计数）',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneDeleted} />,
  },
  {
    id: 'spend-done-deleted-en-dark',
    name: '回执 · 一段已生成，一段已删除（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneDeleted} locale="en" />,
  },
  {
    id: 'spend-done-idle',
    name: '回执 · 一段已生成，一段空闲（零失败中性计数）',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneIdle} />,
  },
  {
    id: 'spend-done-idle-en-dark',
    name: '回执 · 一段已生成，一段空闲（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneIdle} locale="en" />,
  },
  {
    id: 'spend-done-recoverable',
    name: '回执 · 一段已生成，一段可恢复（零失败中性计数）',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.doneRecoverable} />,
  },
  {
    id: 'spend-done-recoverable-en-dark',
    name: '回执 · 一段已生成，一段可恢复（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.doneRecoverable} locale="en" />,
  },
  {
    id: 'spend-offer-open',
    name: '回执 · 确认条开着，镜头组留在原位',
    source: RECEIPT,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.offerOpen} />,
  },
  {
    id: 'spend-offer-open-en-dark',
    name: '回执 · 确认条开着，镜头组留在原位（English · dark）',
    source: RECEIPT,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.offerOpen} locale="en" />,
  },
  {
    id: 'spend-done-en-dark',
    name: '发完（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.done} locale="en" />,
  },
  {
    id: 'spend-not-sent',
    name: '镜 02 没发出去：那一行写原因；条上原因 + 先不发了 · 再试一次',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.notSent} />,
  },
  {
    id: 'spend-not-sent-en-dark',
    name: '没发出去（English · dark）',
    source: SOURCE_Q1,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.notSent} locale="en" />,
  },
  {
    id: 'spend-rejected',
    name: '镜 02 参数被拒：先不发了 · ⊙ 去改镜 02',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.rejected} />,
  },
  {
    id: 'spend-rejected-en',
    name: '参数被拒（English）',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.rejected} locale="en" />,
  },
  {
    id: 'spend-unclear',
    name: '结果未知：不说没花钱，先不发了 · ⊙ 去看镜 02',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.unclear} />,
  },
  {
    id: 'spend-blocked',
    name: '本机就判得出发不出去（提示词空着）：去改镜 01',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.blocked} />,
  },
  {
    id: 'spend-blocked-one',
    name: '三段里一段发不出去：只多一行说明，生成 2 段',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.blockedOne} />,
  },
  {
    id: 'spend-price-partial',
    name: '部分有价：已知印「约 N 积分」、未知印 —，小计仅加已知项并注明未计入',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.pricePartial} scene={{ openPerShot: true }} />,
  },
  {
    id: 'spend-price-partial-en-dark',
    name: '部分有价（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.pricePartial} locale="en" scene={{ openPerShot: true }} />,
  },
  {
    id: 'spend-price-unknown',
    name: '价格算不出：按钮写「价未知」，照常可点',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.priceUnknown} />,
  },
  {
    id: 'spend-price-unknown-en-dark',
    name: '价格算不出（English · dark）',
    source: SOURCE,
    coverage: 'shell',
    scheme: 'dark',
    render: () => <Cell scenario={SCENARIOS.priceUnknown} locale="en" />,
  },
  {
    id: 'spend-model-changed',
    name: '节点里换过模型：共同参数不再说「Nomi 选的」',
    source: SOURCE,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.modelChanged} />,
  },
  {
    id: 'spend-brake-retry',
    name: '「直接生成」档刹车：同一镜连续失败（条上多一行原因）',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.brakeRetry} />,
  },
  {
    id: 'spend-brake-out-of-plan-en',
    name: '「直接生成」档刹车：计划外的镜头（English）',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.brakeOutOfPlan} locale="en" />,
  },
  {
    id: 'spend-unreadable',
    name: '读不到待决出价：会说话的缺卡（不是「没有」）',
    source: SOURCE_Q1,
    coverage: 'shell',
    render: () => <Cell scenario={SCENARIOS.unreadable} />,
  },
  {
    id: 'spend-budget-start',
    name: '整条预算 · 拍三镜前定上限，先拍前两镜',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    render: () => <Cell key="spend-budget-start" scenario={budgetStart} />,
  },
  {
    id: 'spend-budget-start-en-dark-narrow',
    name: '整条预算 · 拍三镜前定上限，先拍前两镜（English · dark · 320）',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <Cell key="spend-budget-start-en-dark-narrow" scenario={budgetStart} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-budget-near',
    name: '整条预算 · 第 2 镜在发，提醒余款可能不够',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    render: () => <Cell key="spend-budget-near" scenario={budgetNear} />,
  },
  {
    id: 'spend-budget-near-en-dark-narrow',
    name: '整条预算 · 第 2 镜在发，提醒余款可能不够（English · dark · 320）',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <Cell key="spend-budget-near-en-dark-narrow" scenario={budgetNear} locale="en" width={NARROW} />,
  },
  {
    id: 'spend-budget-paused',
    name: '整条预算 · 第 3 镜前停，改上限后再确认',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    render: () => <Cell key="spend-budget-paused" scenario={budgetPaused} />,
  },
  {
    id: 'spend-budget-paused-en-dark-narrow',
    name: '整条预算 · 第 3 镜前停，改上限后再确认（English · dark · 320）',
    source: BUDGET_SOURCE,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <Cell key="spend-budget-paused-en-dark-narrow" scenario={budgetPaused} locale="en" width={NARROW} />,
  },
]
