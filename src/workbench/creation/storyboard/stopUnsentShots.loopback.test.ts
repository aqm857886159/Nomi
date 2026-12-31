import { describe, expect, it, vi } from 'vitest'
// 搭台里换掉了 Electron，得排在别的前面。
import { cardOf, designOf, nodes, nomi, placeOnCanvas, PROJECT, STORYBOARDS, vendorHandsOutTickets, vendorKeepsWorking } from './testSupport/hisOwnStoryboard.testkit'
import { sentWithin, vendorRefusal } from '../../../../electron/capabilityCore/canvasShotTestUtils'
import { openCanvasRuns } from '../../../../electron/productionRun/canvasShotRunIndex'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { waitsForProvider } from '../../generationCanvas/model/progressView'
import { stopUnsentTask } from '../../generationCanvas/runner/localTaskControl'
import { stopUnsentShotsOf } from '../../generationCanvas/runner/stopRemovedCards'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { buildTaskCenterView } from '../../taskCenter/taskCenterEntries'
import { useWorkbenchStore } from '../../workbenchStore'
import { generateShotRow } from './exec/storyboardRowActions'

// 供应商说「忙、没收」，Nomi 排着再试的那几镜：没花过钱，他取消、删卡、删分镜都要真停，一次都不再发。
// 真窗口代码、真主进程、真账本，只有供应商是假的。

const sent = () => nomi.main.vendor.executes.length
/** 够它再试两回。 */
const RETRIES_MS = 2_600
const canvas = () => useGenerationCanvasStore.getState()
const queue = () => useGenerationQueueStore.getState()
const rows = () => buildTaskCenterView({ projectId: PROJECT, entries: queue().entries, batches: queue().batches, nodes: nodes(), fallbackTitle: '镜', now: Date.now() }).rows
const rowOf = (nodeId: string) => rows().find(row => row.nodeId === nodeId)
const openRuns = () => openCanvasRuns(nomi.main.root)

/** 他自己新建的分镜，第 1 镜点了生成。 */
async function clickFirstShot() {
  const [, make] = STORYBOARDS[1]
  const designId = await make()
  await placeOnCanvas(designId)
  return { designId, card: cardOf(designId, 0).id }
}
const generate = (designId: string) => {
  const { plan } = designOf(designId)
  void generateShotRow({ initiator: 'user', documentId: 'doc', designId, plan }, plan.shots[0], null)
}
async function waitingForTheProvider(card: string) {
  await vi.waitFor(() => expect(rowOf(card)).toMatchObject({ group: 'queued', cancel: 'free' }))
}

const WAYS = [
  ['任务面板这一行的「取消」', (card: string) => queue().cancelEntry(rowOf(card)!.batchId, card)],
  ['「取消排队的 N 个」', (card: string) => { queue().cancelBatchRemaining(rowOf(card)!.batchId) }],
  ['把卡删掉', (card: string) => canvas().deleteNode(card)],
  ['把整份分镜删掉', (_card: string, designId: string) => {
    useWorkbenchStore.getState().deleteStoryboardDesign(designId, 'doc')
    stopUnsentShotsOf([designId])
  }],
] as const

it.each(WAYS)('%s：供应商空出来以后也不再发', async (_way, stop) => {
  const { designId, card } = await clickFirstShot()
  vendorHandsOutTickets(1)
  generate(designId)
  await waitingForTheProvider(card)

  stop(card, designId)
  await vi.waitFor(() => expect(rowOf(card)).toMatchObject({ group: 'done', outcome: 'cancelled' }))
  vendorHandsOutTickets()
  expect(await sentWithin(sent, RETRIES_MS)).toBe(0)
  expect(openRuns()).toEqual([])
})

it('删了又撤销：卡回到能点生成的样子，不自己又发出去；再点一次才发', async () => {
  const { designId, card } = await clickFirstShot()
  vendorHandsOutTickets(1)
  generate(designId)
  await waitingForTheProvider(card)
  canvas().deleteNode(card)
  await vi.waitFor(() => expect(rowOf(card)?.outcome).toBe('cancelled'))

  vendorHandsOutTickets()
  canvas().undo()
  expect(await sentWithin(sent, RETRIES_MS)).toBe(0)
  expect(nodes().find(node => node.id === card)).toMatchObject({ status: 'idle', runs: [] })
  expect(rowOf(card)?.outcome).toBe('cancelled')
  const before = sent()
  generate(designId)
  await vi.waitFor(() => expect(sent()).toBe(before + 1))
})

it('已经收下的那一笔，删卡不取消；撤销以后结果照样落回来', async () => {
  const { designId, card } = await clickFirstShot()
  const vendor = vendorKeepsWorking()
  generate(designId)
  await vi.waitFor(() => expect(sent()).toBe(1))
  canvas().deleteNode(card)
  expect(await sentWithin(sent, 50)).toBe(0)
  expect(rowOf(card)?.outcome).toBeUndefined()
  vendor.finish()
  await vi.waitFor(() => expect(rowOf(card)?.group).toBe('done'))
  canvas().undo()
  await vi.waitFor(() => expect(nodes().find(node => node.id === card)?.status).toBe('success'))
})

it('取消时那一下正在路上、供应商没给回音：收没收下说不清，不许写成已取消', async () => {
  const { designId, card } = await clickFirstShot()
  vendorHandsOutTickets(1)
  generate(designId)
  await waitingForTheProvider(card)
  let noAnswer!: (error: unknown) => void
  await new Promise<void>(arrived => {
    nomi.main.vendor.answer = () => new Promise((_, reject) => { noAnswer = reject; arrived() })
  })

  queue().cancelEntry(rowOf(card)!.batchId, card)
  noAnswer(vendorRefusal(504, 'upstream timed out'))
  expect(await sentWithin(sent, RETRIES_MS)).toBe(0)
  const [{ runId }] = openRuns()
  expect(nomi.main.repository.read(PROJECT, runId)).toMatchObject({ status: 'draft', jobs: [{ status: 'submission_unknown' }] })
  expect(rowOf(card)).toMatchObject({ group: 'running', outcome: undefined })
  expect(nodes().find(node => node.id === card)).toMatchObject({ status: 'running', runs: [{ status: 'running' }] })
  // 窗口还会替他再问两分钟才认「没取回来」：这一条不等它。
  stopUnsentTask(card, queue().entries[0].runRecordId!)
})

describe('卡上有一笔付过钱、还能取回的旧记录', () => {
  async function withPaidOne() {
    const { designId, card } = await clickFirstShot()
    canvas().applyRunOutcome(card, { kind: 'run-started', run: { id: 'paid-before', status: 'running', startedAt: 1, projectId: PROJECT, taskId: 'ticket-paid' } as never })
    canvas().applyRunOutcome(card, { kind: 'status', runId: 'paid-before', status: 'recoverable', error: '没取回来' })
    const paid = () => nodes().find(node => node.id === card)
    expect(paid()).toMatchObject({ status: 'recoverable', runs: [{ id: 'paid-before', status: 'recoverable', taskId: 'ticket-paid' }] })
    vendorHandsOutTickets(1)
    generate(designId)
    // 面板上「重新取回」那一行还在最前，新点的这次折在它下面，照样能取消。
    await vi.waitFor(() => expect(rowOf(card)).toMatchObject({ group: 'attention', historyAttempts: [{ action: { kind: 'cancel_generation_queue' } }] }))
    await vi.waitFor(() => expect(waitsForProvider(paid())).toBe(true))
    return { card, paid }
  }

  it.each([['取消', false], ['删卡再撤销', true]] as const)('再排队、%s：那一笔还取得回来', async (_way, remove) => {
    const { card, paid } = await withPaidOne()
    if (remove) canvas().deleteNode(card)
    else queue().cancelEntry(queue().entries[0].batchId, card)
    await vi.waitFor(() => expect(queue().entries[0].state).toBe('cancelled'))
    if (remove) canvas().undo()

    await vi.waitFor(() => expect(paid()).toMatchObject({ status: 'recoverable' }))
    expect(paid()!.runs).toEqual([expect.objectContaining({ id: 'paid-before', status: 'recoverable', taskId: 'ticket-paid' })])
    expect(rowOf(card)).toMatchObject({ group: 'attention', action: { kind: 'recover_generation' } })
  })
})
