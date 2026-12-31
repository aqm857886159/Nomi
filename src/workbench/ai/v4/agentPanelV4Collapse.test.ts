// 折叠层：把「同一件事失败了六次」读成一件事，而不是六件事。
//
// 夹具直接照 2026-09-06 打包版那次真实使用：用户让 Agent 从原稿重拆 10 镜，
// 「创建或修改镜头卡」连续失败 6 次，中间夹着模型的三段自我纠正，最后它放弃工具改口。
import { describe, expect, it } from 'vitest'
import { zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'
import { zhAgentResident } from '../../../i18n/locales/agentResident'
import { creatorSentenceOf } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'
import { laneToolFailureSummary } from '../lane/laneToolFailureText'
import { collapseV4Flow } from './agentPanelV4Collapse'
import type { ToolReceipt, V4FlowItem, V4ToolStatus } from './agentPanelV4Types'

const t = (key: string, options?: Record<string, unknown>): string =>
  options ? `${key}(${Object.values(options).join(',')})` : key

const receipt = (label: string, status: V4ToolStatus, summary?: string): ToolReceipt =>
  Object.freeze({ label, action: 'canvas' as const, status, ...(summary ? { summary } : {}) })

const tool = (label: string, status: V4ToolStatus, summary?: string): V4FlowItem =>
  ({ kind: 'tool', receipt: receipt(label, status, summary) })

const assistant = (text: string): V4FlowItem => ({ kind: 'assistant', text, status: 'complete' })

/** 没做成的那几步：原因就写在那一行上，后面不再跟一条错误。 */
function failedRows(item: V4FlowItem | undefined): { step: string; reason: string; count: number }[] {
  if (!item || item.kind !== 'process') throw new Error('expected a process item')
  expect(item.details?.some(detail => detail.item.kind === 'error')).toBe(false)
  return (item.details ?? []).flatMap(({ item: row }) =>
    row.kind === 'tool-failed' ? [{ step: row.receipt.label, reason: row.receipt.summary, count: row.count }] : [])
}

describe('跑着的那一行', () => {
  const READ = zhAgentResident.toolTranscriptRead
  const lineOf = (...receipts: ToolReceipt[]) => {
    const item = collapseV4Flow(receipts.map(entry => ({ kind: 'tool' as const, receipt: entry })), t, undefined, true)[0]
    return item?.kind === 'process' ? item.label : undefined
  }
  it('报了进度就把进度写在收起的那一行上，不用点开', () => {
    const listening = { ...receipt(READ, 'input-available'), progress: '在听 口播.mp4，约还要 40 秒' }
    expect(lineOf(listening)).toBe('在听 口播.mp4，约还要 40 秒')
    expect(lineOf(listening, receipt('look_at_canvas', 'input-streaming'))).toBe('在听 口播.mp4，约还要 40 秒')
  })
  it('没报进度的还是写工具名', () => {
    expect(lineOf(receipt(READ, 'input-available'))).toBe(READ)
  })
})

it.each(['model_connection_not_found', 'model_selection_interrupted'])('模型设置的步骤说清连接选择结果，不冒充打开页面失败 (%s)', code => {
  const failure = { code }
  const label = zhAgentResident.toolModelSetup
  const row = { ...receipt(label, 'output-error', laneToolFailureSummary(t, failure)), failure }
  const [step] = collapseV4Flow([{ kind: 'tool', receipt: row }], t)
  expect(step).toMatchObject({ kind: 'process', failed: 'agentToolFailure.' + code })
  expect(failedRows(step)).toEqual([{ step: label, reason: 'agentToolFailure.' + code, count: 1 }])
})

it('keeps rereads separate without counting retries or clearing a real failure', () => {
  const read: V4FlowItem = { kind: 'tool', receipt: {
    ...receipt(zhAgentPanelV4.rereadAfterHandEdit, 'output-error'), rereadAfterHandEdit: true,
  } }
  const [pair] = collapseV4Flow([read, { kind: 'tool', receipt: { ...read.receipt } }], t, undefined, false)
  expect(pair).toMatchObject({ retries: 0, details: [{ item: { kind: 'tool' } }, { item: { kind: 'tool' } }] })
  expect(pair).not.toHaveProperty('failed')
  const [mixed] = collapseV4Flow([tool('write', 'output-error', 'real failure'), read], t, undefined, false)
  expect(failedRows(mixed)).toEqual([{ step: 'write', reason: 'real failure', count: 1 }])
})

describe('③ 同一个工具连着调 N 次 → 一行', () => {
  it('六次失败折成一行，带次数、「全部失败」和第一条原因', () => {
    const flow = collapseV4Flow(
      Array.from({ length: 6 }, (_, index) =>
        tool('改镜头', 'output-error', index === 0 ? '第一次的原因' : '同一个错'),
      ),
      t,
    )
    expect(flow.map(item => item.kind)).toEqual(['process'])
    // 是哪一步没成写在收起的那一行上，不用点开。
    expect(flow[0]?.kind === 'process' && flow[0].failed).toBe('agentPanelV4.processFailed(改镜头)')
    // 后面五条是同一堵墙的复读：一行、写次数、原因取第一条，不再另挂一条说第二遍。
    expect(failedRows(flow[0])).toEqual([{ step: '改镜头', reason: '第一次的原因', count: 6 }])
    expect(flow[0]?.kind === 'process' && flow[0].details).toHaveLength(1)
  })

  it('前面几次成了、最后一次没成：成的照常折一行，没成的自己一行写原因', () => {
    const flow = collapseV4Flow(
      [tool('改镜头', 'output-available'), tool('改镜头', 'output-available'), tool('改镜头', 'output-error', '必须是数组')],
      t,
    )
    const details = flow[0]?.kind === 'process' ? flow[0].details ?? [] : []
    expect(details.map(detail => [detail.item.kind, detail.index])).toEqual([['tool-group', 0], ['tool-failed', 2]])
    expect(failedRows(flow[0])).toEqual([{ step: '改镜头', reason: '必须是数组', count: 1 }])
  })

  it('两步都没成：收起的那一行写第一步的名字，再写一共几步', () => {
    const flow = collapseV4Flow([tool('改镜头', 'output-error', '甲'),
      { kind: 'tool', receipt: { ...receipt('放进时间轴', 'output-error', '乙'), action: 'timeline' } }], t)
    expect(flow[0]?.kind === 'process' && flow[0].failed).toBe('agentPanelV4.processFailedMore(2,改镜头)')
    expect(failedRows(flow[0]).map(row => row.reason)).toEqual(['甲', '乙'])
  })

  it('单次工具也收进过程，回答始终展开', () => {
    const flow = collapseV4Flow([tool('修改文稿', 'output-available'), assistant('改好了')], t)
    expect(flow.map((item) => item.kind)).toEqual(['process', 'assistant'])
  })

  it('时间轴改动那一行留在原处：改了哪几处、撤销和「已撤销」不用展开就看得见', () => {
    const edit = tool('改时间轴', 'output-available')
    if (edit.kind !== 'tool') throw new Error('not a tool')
    const live = { kind: 'tool' as const, receipt: { ...edit.receipt, ownRow: true, undoable: true } }
    const flow = collapseV4Flow([tool('读时间轴', 'output-available'), live, assistant('改好了')], t)
    expect(flow.map(item => item.kind)).toEqual(['process', 'tool', 'assistant'])
    // 没有这一项的旧回执（这次会话之外的）照常收进过程。
    expect(collapseV4Flow([edit, assistant('改好了')], t).map(item => item.kind)).toEqual(['process', 'assistant'])
  })

  it('不同工具不合并：相邻同名才是一段', () => {
    const flow = collapseV4Flow(
      [tool('读取文稿', 'output-available'), tool('创建或修改镜头卡', 'output-error', '必须是数组'), tool('创建或修改镜头卡', 'output-error', '必须是数组')],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process'])
    // 两个不同标签仍然是两行（行的身份是 action + 标签）。
    const details = flow[0]?.kind === 'process' ? flow[0].details ?? [] : []
    expect(details.map(detail => detail.item.kind)).toEqual(['tool', 'tool-failed'])
    expect(failedRows(flow[0]).map(entry => entry.step)).toEqual(['创建或修改镜头卡'])
  })

  it('有成功有失败时不写「全部失败」——那是两件事', () => {
    const flow = collapseV4Flow(
      [tool('创建或修改镜头卡', 'output-error'), tool('创建或修改镜头卡', 'output-available')],
      t,
    )
    const group = flow[0]?.kind === 'process' ? flow[0].details?.[0]?.item : undefined
    if (!group) throw new Error('missing process detail')
    if (group.kind !== 'tool-group') throw new Error('应折成一组')
    expect(group.trailing).toBe('agentPanelV4.toolGroupSomeFailed(1)')
    expect(group.status).toBe('output-available')
  })

  it('被拒绝的工具组不写「全部完成」：区分全拒绝、混拒绝、混失败与已回答', () => {
    const allDenied = collapseV4Flow([tool(zhAgentResident.toolShell, 'output-denied'), tool(zhAgentResident.toolShell, 'output-denied')], t)
    const allDeniedGroup = allDenied[0]?.kind === 'process' ? allDenied[0].details?.[0]?.item : undefined
    expect(allDeniedGroup).toMatchObject({ kind: 'tool-group', status: 'output-denied', trailing: 'agentPanelV4.toolGroupAllDenied' })

    const mixedDenied = collapseV4Flow([tool(zhAgentResident.toolShell, 'output-available'), tool(zhAgentResident.toolShell, 'output-denied')], t)
    const mixedDeniedGroup = mixedDenied[0]?.kind === 'process' ? mixedDenied[0].details?.[0]?.item : undefined
    expect(mixedDeniedGroup).toMatchObject({ kind: 'tool-group', status: 'output-denied', trailing: 'agentPanelV4.toolGroupSomeDenied(1)' })
    expect(mixedDeniedGroup?.kind === 'tool-group' && mixedDeniedGroup.trailing).not.toBe('agentPanelV4.toolGroupAllDone')

    const mixedErrDenied = collapseV4Flow([tool(zhAgentResident.toolShell, 'output-error'), tool(zhAgentResident.toolShell, 'output-denied')], t)
    const mixedErrDeniedGroup = mixedErrDenied[0]?.kind === 'process' ? mixedErrDenied[0].details?.[0]?.item : undefined
    expect(mixedErrDeniedGroup).toMatchObject({
      kind: 'tool-group',
      status: 'output-denied',
      trailing: 'agentPanelV4.toolGroupSomeFailed(1) · agentPanelV4.toolGroupSomeDenied(1)',
    })

    const answered = collapseV4Flow([
      { kind: 'tool', receipt: { ...receipt('已回答', 'output-denied'), answered: true as const } },
      { kind: 'tool', receipt: { ...receipt('已回答', 'output-denied'), answered: true as const } },
    ], t)
    const answeredGroup = answered[0]?.kind === 'process' ? answered[0].details?.[0]?.item : undefined
    expect(answeredGroup).toMatchObject({ kind: 'tool-group', status: 'output-available', trailing: 'agentPanelV4.toolGroupAllDone' })
  })
})

it('一组里全是被打断的：整组也写「中断」，不写「全部失败」', () => {
  const stopped = { kind: 'tool' as const, receipt: { ...receipt('拆片子', 'output-error'), trailing: '中断' } }
  const flow = collapseV4Flow([stopped, stopped], t)
  expect(flow[0]?.kind === 'process' && flow[0].details?.[0]?.item).toMatchObject({ kind: 'tool-group', trailing: '中断' })
})

describe('② 过程自述折起来，最终回答摊开', () => {
  it('没有可靠正文边界时，每段助手文本都保留可见', () => {
    const flow = collapseV4Flow(
      [
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        assistant('我看到参数需要是数组而不是字符串，让我修正'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        assistant('我把 JSON 字符串化两次了'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        assistant('看起来工具调用有问题，我直接把分镜写进文稿。'),
      ],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process', 'assistant', 'assistant', 'assistant'])
    expect(failedRows(flow[0])).toHaveLength(1)
    const final = flow[3]!
    if (final.kind !== 'assistant') throw new Error('最终回答必须留在流里')
    expect(final.text).toContain('直接把分镜写进文稿')
  })

  it('切不开正文时，开头那段话留在流里——绝不能一条摊开的回答都不剩', () => {
    // 宿主把整回合的助手正文合并成一条，拿不到调用偏移量就切不开，那一条会整段落在
    // 工具**前面**。这时候若把它也折进过程行，用户一个字的回答都看不到——比平铺更糟。
    const flow = collapseV4Flow(
      [
        assistant('我先看看画布。已经按脚本排好了。'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
      ],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process', 'assistant'])
    expect(failedRows(flow[0])).toHaveLength(1)
  })

  it('夹在两次调用之间的助手文本不按位置猜成过程', () => {
    const flow = collapseV4Flow(
      [
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        assistant('让我修正。'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
      ],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process', 'assistant'])
    expect(failedRows(flow[0])).toHaveLength(1)
  })

  it('没有中间自述时仍用同一个过程摘要', () => {
    const flow = collapseV4Flow(
      [tool('创建或修改镜头卡', 'output-error', '必须是数组'), tool('创建或修改镜头卡', 'output-error', '必须是数组'), assistant('失败了')],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process', 'assistant'])
    expect(failedRows(flow[0])).toHaveLength(1)
  })

  it('用户气泡截断一段：下一轮的收据不会被折进上一轮', () => {
    const flow = collapseV4Flow(
      [
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        { kind: 'user', text: '换个方式' },
        tool('修改文稿', 'output-available'),
      ],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process', 'user', 'process'])
    expect(failedRows(flow[0])).toHaveLength(1)
  })

  it('思考行接在流尾时收入同一过程明细', () => {
    const flow = collapseV4Flow(
      [
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        { kind: 'thinking', label: '正在想…', meta: '4s' },
      ],
      t,
    )
    expect(flow.map((item) => item.kind)).toEqual(['process'])
    expect(failedRows(flow[0])).toHaveLength(1)
  })
})

// 2026-09-21 用户拍板 ①②：回合中安静披露，终态才出红条。
// 真截图 v4-reconcile/now-A1-panel.png：停止钮 ■ 还亮着，上面已经排了三条红。
describe('回合还在跑的时候：安静披露，不弹红条', () => {
  it('跑着的时候一条红条都不出——那一次只是还没等到它的后继', () => {
    const flow = collapseV4Flow(
      [tool('创建或修改镜头卡', 'output-error', '必须是数组'), tool('创建或修改镜头卡', 'input-available')],
      t,
    )
    expect(flow.map(item => item.kind)).toEqual(['process'])
    expect(flow[0]?.kind === 'process' && flow[0].running).toBe(true)
    expect(flow[0]?.kind === 'process' && flow[0].failed).toBeUndefined()
    expect(failedRows(flow[0])).toEqual([])
  })

  it('摘要说「第 N 次尝试」，展开才见那句灰字', () => {
    const flow = collapseV4Flow(
      [
        tool('创建或修改镜头卡', 'output-error', '必须是数组'),
        tool('创建或修改镜头卡', 'output-error', '还是不对'),
        tool('创建或修改镜头卡', 'input-available'),
      ],
      t,
    )
    const process = flow[0]
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.running).toBe(true)
    expect(process.label).toBe('agentPanelV4.processAttempt(3)')
    expect(process.retryNote).toBe('agentPanelV4.processRetryingDetail')
  })

  it('说不出原因的仍是普通一行——行尾已经写着「失败」，不把动作名说成原因', () => {
    // 真实夹具里有这种：宿主只给了「这一步失败了」，没有任何原因字段。
    const flow = collapseV4Flow([tool('停止任务', 'output-error')], t)
    expect(flow[0]?.kind === 'process' && flow[0].failed).toBe('agentPanelV4.processFailed(停止任务)')
    expect(failedRows(flow[0])).toEqual([])
  })

  it('回合落定之后同一批收据才出红条，并且写出是哪一步没成', () => {
    const flow = collapseV4Flow(
      [tool('创建或修改镜头卡', 'output-error', '必须是数组'), tool('创建或修改镜头卡', 'output-error', '还是不对')],
      t,
    )
    expect(flow[0]?.kind === 'process' && flow[0].failed).toBe('agentPanelV4.processFailed(创建或修改镜头卡)')
    expect(flow[0]?.kind === 'process' && flow[0].retryNote).toBeUndefined()
    expect(failedRows(flow[0])).toHaveLength(1)
  })

  it('同一次自纠按**动作**认，不按那一次的措辞——换了参数重发仍算一次重试', () => {
    // label 跟着参数走：模型换个参数重发，label 就变了。按 label 认的话重试数恒为 0，
    // 被退回的那一次也永远等不到后继，回合结束还挂着一条红条（成功的回合里也挂着）。
    const flow = collapseV4Flow(
      [
        tool('创建镜头卡（10 镜）', 'output-error', '必须是数组'),
        tool('创建镜头卡（10 镜，数组）', 'output-available'),
      ],
      t,
    )
    const process = flow[0]
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.retries).toBe(1)
    expect(process.failed).toBeUndefined()
    expect(failedRows(process)).toEqual([])
  })

  it('他叫停或关了软件，那一行写停在哪、怎么接着来，不写没成；真没成的照写', () => {
    const sentence = 'stopped at shot 4, say continue.'
    const stopped = (failure?: ToolReceipt['failure']): V4FlowItem => ({ kind: 'tool',
      receipt: { ...receipt('take apart', 'output-error', sentence), ...(failure ? { failure } : {}) } })
    const [halted] = collapseV4Flow([tool('look', 'output-available'), stopped({ code: 'capability_cancelled', ...creatorSentenceOf(sentence) })], t)
    expect(halted).toMatchObject({ kind: 'process', label: sentence, stopped: true })
    expect(halted).not.toHaveProperty('failed')
    expect(failedRows(halted)).toEqual([])
    const [broken] = collapseV4Flow([tool('look', 'output-available'), stopped()], t)
    expect(broken).toMatchObject({ failed: 'agentPanelV4.processFailed(take apart)' })
    expect(broken).not.toHaveProperty('stopped')
    // 工具自己拒绝（无宿主停止事实）和收尾待核对，绝不能当成已经叫停。
    const [elsewhere] = collapseV4Flow([stopped({ code: 'capability_cancelled' })], t)
    expect(elsewhere).toMatchObject({ failed: 'agentPanelV4.processFailed(take apart)' })
    expect(elsewhere).not.toHaveProperty('stopped')
    const [mixed] = collapseV4Flow([
      { kind: 'tool', receipt: { ...receipt('take apart', 'output-error', sentence), stopOutcome: 'check',
        failure: { code: 'capability_receipt_unresolved', ...creatorSentenceOf(sentence) } } },
      { kind: 'tool', receipt: { ...receipt('look', 'output-denied'), stopOutcome: 'stopped' } },
    ], t)
    expect(mixed).toMatchObject({ failed: 'agentPanelV4.spendCard.pointerUnclear', retries: 0 })
    expect(mixed).not.toHaveProperty('stopped')
    expect(failedRows(mixed)).toEqual([{ step: 'take apart', reason: sentence, count: 1 }])
  })
})

describe('process retry summary', () => {
  it.each([0, 1, 2])('selects a complete localized summary for %i retries', async retries => {
    const { createInstance } = await import('i18next')
    const { zhAgentPanelV4, enAgentPanelV4 } = await import('../../../i18n/locales/agentPanelV4')
    for (const [lng, locale, expected] of [
      ['zh-CN', zhAgentPanelV4, retries ? `执行了 ${retries + 1} 步操作 · ${retries} 次重试` : '执行了 1 步操作'],
      ['en', enAgentPanelV4, retries ? `${retries + 1} steps · ${retries} ${retries === 1 ? 'retry' : 'retries'}` : '1 step'],
    ] as const) {
      const i18n = createInstance()
      await i18n.init({ lng, resources: { [lng]: { translation: { agentPanelV4: locale } } } })
      const flow = collapseV4Flow([
        ...Array.from({ length: retries }, () => tool('读取文稿', 'output-error')),
        tool('读取文稿', 'output-available'),
      ], (key, options) => String(i18n.t(key, options)))
      expect(flow[0]).toMatchObject({ kind: 'process', retries, label: expected })
    }
  })
})


describe('C77 process thinking projection', () => {
  const thoughts = Array.from({ length: 5 }, (_, i): V4FlowItem => ({
    kind: 'thinking', label: '思考中…', meta: `${i + 1}s`, text: `思考正文 ${i}`, streaming: false,
  }))
  const calls = [tool('读取文稿', 'output-available'), tool('保存分镜', 'output-error'),
    tool('保存分镜', 'output-available'), tool('读取分镜', 'output-available')]
  const input = thoughts.flatMap((thought, i) => calls[i] ? [thought, calls[i]!] : [thought])

  it('N thoughts and M tools retain one complete disclosure before every tool', () => {
    const process = collapseV4Flow(input, t)[0]
    if (process?.kind !== 'process') throw new Error('missing process')
    const details = process.details!
    expect(details.filter(detail => detail.item.kind === 'thinking')).toHaveLength(1)
    expect(details[0]?.item).toMatchObject({ kind: 'thinking', streaming: false,
      text: thoughts.map(thought => thought.kind === 'thinking' ? thought.text : '').join('\n\n') })
    expect(details.slice(1).every(detail => ['tool', 'tool-group'].includes(detail.item.kind))).toBe(true)
    expect(process).toMatchObject({ toolCount: 4, retries: 1 })
    expect(details.slice(1).map(detail => detail.index)).toEqual([1, 3, 7])
  })

  it('running process uses only its live summary even with completed thoughts', () => {
    const live = [...input, tool('读取分镜', 'input-streaming')]
    const process = collapseV4Flow(live, t)[0]
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.running).toBe(true)
    expect(process.details!.filter(detail => detail.item.kind === 'thinking')).toHaveLength(0)
  })

  it('streaming thought after settled receipts still belongs to the live summary', () => {
    const process = collapseV4Flow([...input, { kind: 'thinking', label: '思考中…', meta: '', text: '继续核对', streaming: true }], t)[0]
    expect(process).toMatchObject({ kind: 'process', running: true })
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.details!.some(detail => detail.item.kind === 'thinking')).toBe(false)
  })

  it('metadata-only thoughts leave no empty disclosure and tools remain intact', () => {
    const process = collapseV4Flow([{ kind: 'thinking', label: '思考中…', meta: '4s', streaming: false }, ...calls], t)[0]
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.details!.map(detail => detail.item.kind)).toEqual(['tool', 'tool-group', 'tool'])
    expect(process).toMatchObject({ toolCount: 4, retries: 1 })
  })

  it('streaming answer keeps the process live until the turn settles', () => {
    const process = collapseV4Flow([...input, { kind: 'assistant', text: '已保存', status: 'streaming' }], t)[0]
    expect(process).toMatchObject({ kind: 'process', running: true })
    if (process?.kind !== 'process') throw new Error('missing process')
    expect(process.details!.some(detail => detail.item.kind === 'thinking')).toBe(false)
  })

  it('turn boundaries keep separate thought bodies without mutating replay input', () => {
    const before = JSON.stringify(input)
    const flow = collapseV4Flow([...input, { kind: 'user', text: '下一轮' }, ...input], t)
    const processes = flow.filter(item => item.kind === 'process')
    expect(processes).toHaveLength(2)
    for (const process of processes) {
      expect(process.details!.filter(detail => detail.item.kind === 'thinking')).toHaveLength(1)
    }
    expect(JSON.stringify(input)).toBe(before)
  })
})


it('R03 gives a process and its retained assistant distinct stable identities', () => {
  const flow = collapseV4Flow([
    { ...assistant('Reading'), identity: 'entry-a:0' },
    { ...tool('read_script', 'output-available'), identity: 'entry-a:1' },
  ], t)
  const ids = flow.map(row => row.identity)
  expect(ids.every(Boolean)).toBe(true)
  expect(new Set(ids).size).toBe(ids.length)
})

it('forces running=false on historical and crashed turns when projection.running is false, and keeps the error row', () => {
  const crashed: V4FlowItem[] = [
    { kind: 'user', text: '历史轮' },
    { kind: 'thinking', label: '思考中', meta: '', streaming: true },
    tool('move_clips', 'input-available'),
    { kind: 'error', reason: zhAgentPanelV4.capErrMoveOverlapSummary },
    { kind: 'user', text: '新一轮' },
    { kind: 'thinking', label: '思考中', meta: '', streaming: true },
    tool('read_timeline', 'input-available'),
  ]
  const settledCollapsed = collapseV4Flow(crashed, t, undefined, false)
  const settledProcesses = settledCollapsed.filter(item => item.kind === 'process')
  expect(settledProcesses.every(proc => proc.kind === 'process' && proc.running === false)).toBe(true)

  const liveCollapsed = collapseV4Flow(crashed, t, undefined, true)
  const liveProcesses = liveCollapsed.filter(item => item.kind === 'process')
  expect(liveProcesses).toHaveLength(2)
  expect(liveProcesses[0]).toMatchObject({ kind: 'process', running: false })
  expect(liveProcesses[1]).toMatchObject({ kind: 'process', running: true })

  const errorItem = liveCollapsed.find(item => item.kind === 'error')
  expect(errorItem).toMatchObject({
    kind: 'error',
    reason: zhAgentPanelV4.capErrMoveOverlapSummary,
  })
})

describe('#387 run progress & actionable status accuracy', () => {
  it('keeps a live retry backoff row visible outside the collapsed process and settles the preceding stretch', () => {
    const retry = { attempt: 2, maxAttempts: 4, nextAttemptAt: Date.now() + 5_000 }
    const flow = collapseV4Flow([
      { kind: 'user', text: 'turn-retry' },
      tool('read_storyboard', 'output-available'),
      { kind: 'thinking', identity: 'lane-waiting', label: 'agentPanelV4.thinkingLabel', meta: '', streaming: true, retry },
    ], t, undefined, true)
    expect(flow.map(item => item.kind)).toEqual(['user', 'process', 'thinking'])
    expect(flow[1]).toMatchObject({ kind: 'process', running: false })
    expect(flow[2]).toMatchObject({ kind: 'thinking', streaming: true, retry })
  })

  it('never leaves two running process indicators when an ownRow edit or approval splits a live turn', () => {
    const ownRowEdit: V4FlowItem = {
      kind: 'tool',
      receipt: { ...receipt('edit_timeline', 'output-available'), action: 'timeline', ownRow: true },
    }
    const split = collapseV4Flow([
      { kind: 'user', text: 'turn-split' },
      tool('read_timeline', 'output-available'),
      ownRowEdit,
      tool('write_sequence', 'input-available'),
    ], t, undefined, true)
    const processes = split.filter(item => item.kind === 'process')
    expect(processes).toHaveLength(2)
    expect(processes[0]).toMatchObject({ running: false })
    expect(processes[1]).toMatchObject({ running: true, label: 'write_sequence' })

    const awaitingApproval = collapseV4Flow([
      { kind: 'user', text: 'turn-approval' },
      tool('read_storyboard', 'output-available'),
      tool('propose_batch', 'approval-requested'),
    ], t, undefined, true, true)
    expect(awaitingApproval[1]).toMatchObject({ kind: 'process', running: false })
  })

  it('ignores stale progress from finished tools and does not leak prior recovered retries onto a new active step', () => {
    const finishedWithProgress: V4FlowItem = {
      kind: 'tool',
      receipt: { ...receipt('transcribe_clip', 'output-available'), action: 'timeline', progress: '40s left' },
    }
    const recoveredErr: V4FlowItem = {
      kind: 'tool',
      receipt: { ...receipt('update_shot', 'output-error', 'bad input'), action: 'canvas' },
    }
    const recoveredOk: V4FlowItem = {
      kind: 'tool',
      receipt: { ...receipt('update_shot', 'output-available'), action: 'canvas' },
    }
    const nextStep: V4FlowItem = {
      kind: 'tool',
      receipt: { ...receipt('write_timeline', 'input-available'), action: 'timeline' },
    }
    const [process] = collapseV4Flow([finishedWithProgress, recoveredErr, recoveredOk, nextStep], t, undefined, true)
    expect(process).toMatchObject({
      kind: 'process',
      running: true,
      label: 'write_timeline',
      retries: 1,
    })
    expect(process?.kind === 'process' && process.retryNote).toBeUndefined()
  })

  it('shows thinking or tool summary instead of a stale finished tool name between steps or on cancellation', () => {
    const betweenSteps = collapseV4Flow([
      { kind: 'user', text: 'turn-between' },
      tool(zhAgentResident.toolDocumentRead, 'output-available'),
    ], t, undefined, true)
    expect(betweenSteps[1]).toMatchObject({ kind: 'process', running: true, label: 'agentPanelV4.thinkingLabel' })

    const streamingReply = collapseV4Flow([
      { kind: 'user', text: 'turn-stream' },
      tool(zhAgentResident.toolDocumentRead, 'output-available'),
      { kind: 'assistant', text: 'drafting', status: 'streaming' },
    ], t, undefined, true)
    expect(streamingReply[1]).toMatchObject({ kind: 'process', running: true, label: 'agentPanelV4.processSummary(1)' })

    const cancelled = collapseV4Flow([
      { kind: 'user', text: 'turn-cancel' },
      tool(zhAgentResident.toolDocumentRead, 'output-available'),
      { kind: 'assistant', text: 'partial', status: 'interrupted' },
    ], t, undefined, true)
    expect(cancelled[1]).toMatchObject({ kind: 'process', running: false, label: 'agentPanelV4.processSummary(1)' })
  })
})
