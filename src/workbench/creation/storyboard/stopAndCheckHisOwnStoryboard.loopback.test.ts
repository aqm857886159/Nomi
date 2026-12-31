// 他说「出到哪了」「停掉」「再加一镜」，助手手里只有这份分镜的号（搭台见 testSupport/hisOwnStoryboard.testkit.ts）。
//
// 每一条都拿三样对照：助手听到的回话、主进程的账本、供应商真收到几笔。
// 修之前：助手起草的，停掉说「取消了，没花钱」，两镜照跑照扣；他自己新建的、复制出来的，说没有这份任务。
import { afterEach, describe, expect, it, vi } from 'vitest'

import { cardOf, designOf, nodes, nomi, placeOnCanvas, PROJECT, projectClosed, reopen, shotIdOf, STORYBOARDS, VENDOR, vendorHandsOutTickets, vendorKeepsWorking } from './testSupport/hisOwnStoryboard.testkit'
import { canvasTestRequest, sentWithin, vendorRefusal } from '../../../../electron/capabilityCore/canvasShotTestUtils'
import { openCanvasRuns } from '../../../../electron/productionRun/canvasShotRunIndex'
import { addAnchor, updateAnchor, updateShotAt } from '../../generationCanvas/agent/storyboardPlanEdits'
import { setCanvasBatchConcurrencyForE2E } from '../../generationCanvas/components/canvasProductionScope'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { generateShotRow } from './exec/storyboardRowActions'
import { deleteStoryboardRows, withoutStoryboardRows } from './storyboardDeleteUndo'

const [[, draftedByAssistant], [, hisOwn]] = STORYBOARDS
const edit = (designId: string, change: Parameters<ReturnType<typeof useWorkbenchStore.getState>['editStoryboardPlan']>[1]) =>
  useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, change)
const sent = () => nomi.main.vendor.executes.length
/** 账本上还没收尾的那几笔（画布的每一笔各是一条 Run）。 */
const open = () => openCanvasRuns(nomi.main.root).map(({ runId }) => nomi.main.repository.read(PROJECT, runId)!)

async function generate(designId: string, args: Record<string, unknown> = {}) {
  const reply = await nomi.assistant.call('canvas', 'generate', { operationId: designId, ...args })
  expect(reply, reply.said).toMatchObject({ ok: true })
  return JSON.parse(reply.said.split('\n')[0]) as { operations: string[] }
}
async function said(toolName: 'check_job' | 'cancel_job', jobId: string) {
  const reply = await nomi.assistant.call('canvas', toolName, { domain: 'generation', jobId })
  expect(reply, reply.said).toMatchObject({ ok: true })
  return { words: reply.said, asksFirst: reply.asksFirst, facts: JSON.parse(reply.said.split('\n')[0]) }
}
/** 「出到哪了」：在跑的、出完的、要他看一眼的，各是哪几镜。 */
async function progress(jobId: string) {
  const { facts } = await said('check_job', jobId)
  const named = (shots?: Array<{ shotId: string }>) => (shots ?? []).map(shot => shot.shotId)
  const { inFlightShots, completedShots, attentionShots } = facts.batchProgress ?? {}
  return { running: named(inFlightShots), done: named(completedShots), look: named(attentionShots) }
}
/** 「停掉」：撤不回、照常出照常扣的是哪几镜，真停下的是哪几镜；`asksFirst` 是先弹不弹「停止任务 · 不能撤销」要他点。 */
async function stop(jobId: string) {
  const { words, asksFirst, facts } = await said('cancel_job', jobId)
  const numbers = (shots?: Array<{ number: number }>) => (shots ?? []).map(shot => shot.number)
  return { words, asksFirst, coming: numbers(facts.operation?.stop?.alreadySent), stopped: numbers(facts.operation?.stop?.notSent) }
}
const bothOut = (designId: string) => vi.waitFor(() => expect([0, 1].map(index => cardOf(designId, index).status)).toEqual(['success', 'success']))

afterEach(() => setCanvasBatchConcurrencyForE2E(null))

describe.each(STORYBOARDS)('%s分镜，两镜交出去以后', (_from, build) => {
  it('查：在跑就说在跑，出完就说出完', async () => {
    const id = await build()
    const vendor = vendorKeepsWorking()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))

    expect(await progress(id)).toEqual({ running: ['shot-1', 'shot-2'], done: [], look: [] })
    vendor.finish()
    await bothOut(id)
    expect(await progress(id)).toEqual({ running: [], done: ['shot-1', 'shot-2'], look: [] })
  })

  it('停：两镜都发了，说撤不回、照常出照常扣；再问还是在跑；出来以后回到原来那两行', async () => {
    const id = await build()
    const vendor = vendorKeepsWorking()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    const rows = [cardOf(id, 0).id, cardOf(id, 1).id]

    const reply = await stop(id)

    // 一样都停不住，再弹一张「停止任务」就是让他点一个没用的确认。
    expect(reply).toMatchObject({ asksFirst: false, coming: [1, 2], stopped: [] })
    expect(reply.words).toMatch(/cannot be recalled and will still be billed/)
    expect(reply.words).not.toMatch(/was cancelled|nothing was (charged|spent)/)
    expect({ sent: sent(), ledger: open().map(run => run.status === 'cancelled') }).toEqual({ sent: 2, ledger: [false, false] })
    expect(await progress(id)).toEqual({ running: ['shot-1', 'shot-2'], done: [], look: [] })
    vendor.finish()
    await bothOut(id)
    expect([cardOf(id, 0).id, cardOf(id, 1).id]).toEqual(rows)
    expect(await progress(id)).toEqual({ running: [], done: ['shot-1', 'shot-2'], look: [] })
  })

  it('停：一镜已发、一镜还在排，只有排着的那镜真停下，之后不再发', async () => {
    const id = await build()
    setCanvasBatchConcurrencyForE2E(1)
    const vendor = vendorKeepsWorking()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(1))

    expect(await stop(id)).toMatchObject({ asksFirst: true, coming: [1], stopped: [2] })
    vendor.finish()
    await vi.waitFor(() => expect(cardOf(id, 0).status).toBe('success'))
    expect(await sentWithin(sent, 200)).toBe(0)
    expect(await progress(id)).toMatchObject({ running: [], done: ['shot-1'] })
  })

  it('停：供应商忙、排着再试的那一镜也真停下，之后一次都不再发', async () => {
    const id = await build()
    vendorHandsOutTickets(2)
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    await vi.waitFor(() => expect(open().flatMap(run => run.jobs).some(job => job.providerBusyCount)).toBe(true))

    const reply = await stop(id)

    expect({ asksFirst: reply.asksFirst, coming: reply.coming.length, stopped: reply.stopped.length }).toEqual({ asksFirst: true, coming: 1, stopped: 1 })
    expect(await sentWithin(sent, 1_600)).toBe(0)
  })

  it('补：加的一镜进这份分镜，在跑的两镜不动；接着只出新的那一镜', async () => {
    const id = await build()
    vendorKeepsWorking()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))

    const added = await nomi.assistant.call('canvas', 'add_shots', { operationId: id, media: 'image', model: `fixture-image@${VENDOR}`, shots: [{ prompt: '杯子空了' }] })

    expect(added, added.said).toMatchObject({ ok: true })
    expect(designOf(id).plan.shots.map(shot => shot.prompt)).toEqual(['桌上一只杯子', expect.any(String), '杯子空了'])
    expect(await progress(id)).toMatchObject({ running: ['shot-1', 'shot-2'] })
    await generate(id, { shotIds: [shotIdOf(id, 2)] })
    await vi.waitFor(() => expect(sent()).toBe(3))
    expect(nomi.main.vendor.executes[2].request.prompt).toBe('杯子空了')
    expect(await progress(id)).toMatchObject({ running: ['shot-1', 'shot-2', shotIdOf(id, 2)] })
  })
})

describe('现算最容易漏的几种', () => {
  it.each([['只删那一行', false], ['连卡一起删', true]] as const)('%s：钱还在跑的那一笔照样算进来，重开以后也一样', async (_how, withCard) => {
    const id = await hisOwn()
    vendorHandsOutTickets()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    const card = cardOf(id, 1).id
    edit(id, latest => {
      if (withCard) deleteStoryboardRows(latest, [latest.shots[1]], [card], useGenerationCanvasStore.getState())
      return withoutStoryboardRows(latest, [latest.shots[1]])
    })
    expect({ rows: designOf(id).plan.shots.length, card: nodes().some(node => node.id === card) }).toEqual({ rows: 1, card: !withCard })

    for (const again of [false, true]) {
      if (again) await reopen()
      const { facts, words } = await said('cancel_job', id)
      expect(facts.operation.stop.alreadySent, words).toHaveLength(2)
      expect((await progress(id)).running).toHaveLength(2)
    }
  })

  it('一镜先出首帧图、再出片：图发了撤不回，片没发就不再发，两样都说', async () => {
    const id = await hisOwn()
    edit(id, latest => updateShotAt(latest, 1, { referenceBindings: undefined,
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '杯子的第一眼', modelKey: 'fixture-image', modelVendor: VENDOR, modeId: 't2i' } }] }))
    const vendor = vendorKeepsWorking()
    await generate(id, { shotIds: [shotIdOf(id, 1)] })
    await vi.waitFor(() => expect(sent()).toBe(1))

    const reply = await stop(id)

    expect(reply).toMatchObject({ coming: [2], stopped: [2] })
    vendor.finish()
    expect(await sentWithin(sent, 200)).toBe(0)
  })

  it('同一镜连出两版：两笔都在跑，停的时候一笔不漏', async () => {
    const id = await hisOwn()
    vendorKeepsWorking()
    await generate(id, { shotIds: [shotIdOf(id, 0)] })
    await vi.waitFor(() => expect(sent()).toBe(1))
    const nodeId = cardOf(id, 0).id
    const { main } = nomi
    void main.runs.submit({ projectId: PROJECT, nodeId, runRecordId: 'again', vendor: VENDOR, request: canvasTestRequest(nodeId), gesture: main.gesture,
      senderId: main.senderId, resendDecisionId: main.resendDecisionFor(nodeId) })
    await vi.waitFor(() => expect(sent()).toBe(2))

    const { facts, words } = await said('cancel_job', id)

    expect(facts.operation.stop.alreadySent, words).toMatchObject([{ number: 1 }, { number: 1 }])
  })

  it('复制的分镜：停副本不碰原来那份，停原来那份不碰副本；复制前在跑的只算原来的', async () => {
    const id = await hisOwn()
    setCanvasBatchConcurrencyForE2E(1)
    const vendor = vendorKeepsWorking()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(1))
    const copy = useWorkbenchStore.getState().duplicateStoryboardDesign(id, 'doc')!.id
    expect(await progress(copy)).toEqual({ running: [], done: [], look: [] })
    await generate(copy)
    await vi.waitFor(() => expect(sent()).toBe(2))

    expect(await stop(copy)).toMatchObject({ coming: [1], stopped: [2] })
    expect(await progress(id)).toMatchObject({ running: ['shot-1', 'shot-2'] })
    vendor.finish()
    await vi.waitFor(() => expect(sent()).toBe(3))
    expect(cardOf(copy, 1).status).not.toBe('running')
    expect(await stop(id)).toMatchObject({ coming: [2], stopped: [] })
  })

  it('关掉重开：还在跑的照样查得到，停掉说的和重开前一样', async () => {
    const id = await hisOwn()
    vendorHandsOutTickets()
    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    const before = await progress(id)

    await reopen()

    expect(before).toEqual({ running: ['shot-1', 'shot-2'], done: [], look: [] })
    expect(await progress(id)).toEqual(before)
    expect(await stop(id)).toMatchObject({ coming: [1, 2], stopped: [] })
  })

  it('他自己点的一镜和助手点的一镜：说「停掉」两种都算', async () => {
    const id = await hisOwn()
    vendorKeepsWorking()
    void generateShotRow({ initiator: 'user', documentId: 'doc', designId: id, plan: designOf(id).plan }, designOf(id).plan.shots[0], null)
    await vi.waitFor(() => expect(sent()).toBe(1))
    await generate(id, { shotIds: [shotIdOf(id, 1)] })
    await vi.waitFor(() => expect(sent()).toBe(2))

    expect(await stop(id)).toMatchObject({ coming: [1, 2], stopped: [] })
  })

  it('有一张参考卡：镜号照分镜表的数，参考卡按名字说', async () => {
    const id = await hisOwn()
    edit(id, latest => {
      const withCard = addAnchor(latest)
      return updateAnchor(withCard, withCard.anchors[0].id, { name: '小周', description: '齐肩黑发', modelKey: 'fixture-image', modelVendor: VENDOR, variantId: undefined, modeId: 't2i' })
    })
    await placeOnCanvas(id)
    vendorKeepsWorking()
    // 参考卡先出、出完才轮到镜头，这期间 generate 还没回来；他换一句话说「停掉」。
    void generate(id, { shotIds: [shotIdOf(id, 0)] })
    void nomi.assistant.call('canvas', 'generate', { operationId: id, shotIds: [designOf(id).plan.anchors[0].id] })
    await vi.waitFor(() => expect(sent()).toBe(2))

    const { words } = await said('cancel_job', id)

    expect(words).toMatch(/shot 1\b/)
    expect(words).toContain('小周')
    expect(words).not.toMatch(/shot [23]/)
  })

  it('助手拿着其中一镜的号去停、去查：只说那一镜', async () => {
    const id = await hisOwn()
    vendorKeepsWorking()
    const { operations } = await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))

    expect(await progress(operations[1])).toMatchObject({ running: ['shot-2'] })
    expect(await stop(operations[1])).toMatchObject({ coming: [2], stopped: [] })
  })

  it('供应商收没收下说不清的那一镜：说不清就是说不清，不说没花钱', async () => {
    const id = await hisOwn()
    nomi.main.vendor.answer = async () => { throw vendorRefusal(504, 'gateway timeout') }
    await generate(id, { shotIds: [shotIdOf(id, 0)] })
    await vi.waitFor(() => expect(sent()).toBe(1))
    await vi.waitFor(() => expect(cardOf(id, 0).status).toBe('error'))

    for (const words of [(await said('cancel_job', id)).words, (await said('check_job', id)).words]) {
      expect(words).toMatch(/may have (already )?received/)
      expect(words).not.toMatch(/nothing was (charged|spent)|cost nothing/)
    }
  })

  it('项目关着、窗口答不上来：说现在说不准，不说没在跑、也不说停了；拿着其中一镜的号照样能停', async () => {
    const id = await hisOwn()
    vendorKeepsWorking()
    const { operations } = await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    projectClosed.close()

    for (const toolName of ['check_job', 'cancel_job'] as const) {
      const reply = await nomi.assistant.call('canvas', toolName, { domain: 'generation', jobId: id })
      expect(reply).toMatchObject({ ok: false, asksFirst: true, said: expect.stringMatching(/could not read which generations.*already sent keep running and are billed/s) })
    }
    expect((await said('cancel_job', operations[0])).words).toMatch(/cannot be recalled and will still be billed/)
    await projectClosed.open()
    expect(await progress(id)).toMatchObject({ running: ['shot-1', 'shot-2'] })
  })

  it('助手起草的那份整个删了、一笔都没出过：说没有在跑的，不说没有这份任务', async () => {
    const id = await draftedByAssistant()
    for (const { id: card } of nodes()) useGenerationCanvasStore.getState().deleteNode(card)
    useWorkbenchStore.getState().deleteStoryboardDesign(id, 'doc')

    expect((await said('cancel_job', id)).words).toContain('Nothing was generating or waiting to be sent')
    expect(await progress(id)).toEqual({ running: [], done: [], look: [] })
  })

  it('旧版本里停过的助手分镜（主进程那份草稿已记成取消）：升级以后照样能出、能查、能补', async () => {
    const id = await draftedByAssistant()
    const run = nomi.main.repository.read(PROJECT, id)!
    await nomi.main.service.command(PROJECT, id, { commandId: 'old-stop', expectedRevision: run.revision, type: 'generation.cancel', payload: {}, issuedAt: new Date().toISOString() } as never)
    vendorKeepsWorking()

    await generate(id)
    await vi.waitFor(() => expect(sent()).toBe(2))
    expect(await progress(id)).toMatchObject({ running: ['shot-1', 'shot-2'] })
    expect(await nomi.assistant.call('canvas', 'add_shots', { operationId: id, media: 'image', model: `fixture-image@${VENDOR}`, shots: [{ prompt: '杯子空了' }] })).toMatchObject({ ok: true })
  })
})
