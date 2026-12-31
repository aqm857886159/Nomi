// 助手替他生成分镜里的一镜，从 `generate` 一路走到供应商那头（搭台见 testSupport/hisOwnStoryboard.testkit.ts）。
//
// 分镜有三种来路：助手起草的、他自己新建的、复制出来的。后两种只在文稿里，主进程没有草稿。
// 修之前只有第一种出得来卡，另两种回「3D-BOX 预演查不了，过会儿再试」，再试多少次都一样（0.25.1 起；真用户 12-28 报来过）。
import { describe, expect, it, vi } from 'vitest'

import { cardOf, nomi, PICTURE, placeOnCanvas, shotIdOf, STORYBOARDS, VENDOR } from './testSupport/hisOwnStoryboard.testkit'
import { DIRECTOR_PREVIEW_META_KEY } from '../../generationCanvas/nodes/director/model/directorNodeMeta'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'

/** 3D-BOX 正在给这张卡渲预演。 */
const previewStillRendering = (nodeId: string) => useGenerationCanvasStore.setState(state => ({ nodes: [...state.nodes, {
  id: 'director', kind: 'director', title: '', prompt: '', position: { x: 0, y: 0 },
  meta: { [DIRECTOR_PREVIEW_META_KEY]: { status: 'rendering', revision: 'r1', updatedAt: 1, targetNodeId: nodeId } },
} as (typeof state.nodes)[number]] }))
const rowsOnCard = () => nomi.confirm.mock.calls.at(-1)?.[0].planRows ?? []

describe.each(STORYBOARDS)('助手替他生成一镜：%s分镜', (_from, build) => {
  it('画布上点名第 2 镜：卡出来，卡上写的模型、参数和放的图就是供应商收到的', async () => {
    const designId = await build()
    await placeOnCanvas(designId)

    const reply = await nomi.assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 1).id] })

    expect(reply, reply.said).toMatchObject({ ok: true })
    expect(nomi.confirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(nomi.main.vendor.executes).toHaveLength(1))
    const [{ vendor, request: sent }] = nomi.main.vendor.executes
    const extras = sent.extras as Record<string, unknown>
    expect({ vendor, kind: sent.kind, prompt: sent.prompt, model: extras.modelKey, seconds: extras.duration, first: extras.firstFrameUrl, input: extras.archetypeInput })
      .toEqual({ vendor: VENDOR, kind: 'image_to_video', prompt: '杯子慢慢转过来', model: 'fixture-video', seconds: 8, first: PICTURE, input: { first_frame_url: PICTURE } })
    // 卡上那一行的字，和卡拿去算价钱的那一份，都对着真发出去的这一份。
    expect(rowsOnCard()).toMatchObject([{ id: 'shot:shot-2', label: '镜 2 · 杯子慢慢转过来', checked: true,
      detail: [extras.modelLabel, extras.aspect_ratio, extras.resolution, `${extras.duration}s`].join(' · ') }])
    const priced = (nomi.confirm.mock.calls[0][0].price as unknown as Array<{ request: { vendorKey: string; request: { extras: Record<string, unknown> } } }>)[0].request
    const { idempotencyKey: _key, projectId: _project, ...sameAsPriced } = extras
    expect({ vendor: priced.vendorKey, extras: priced.request.extras }).toEqual({ vendor, extras: sameAsPriced })
  })

  it.each([
    ['创作页点名第 2 镜', 'creation', (designId: string) => ({ operationId: designId, shotIds: [shotIdOf(designId, 1)] }), ['shot:shot-2']],
    ['画布页说整份都生成', 'canvas', (designId: string) => ({ operationId: designId }), ['shot:shot-1', 'shot:shot-2']],
  ] as const)('%s：卡出来，他取消就一笔都不发', async (_how, page, args, rows) => {
    const designId = await build()
    nomi.confirm.mockResolvedValue(false)

    const reply = await nomi.assistant.call(page, 'generate', args(designId))

    expect(reply, reply.said).toMatchObject({ ok: true })
    expect(rowsOnCard().map(row => row.id)).toEqual(rows)
    expect(reply.said).toContain('"outcome":"declined"')
    expect(nomi.main.vendor.executes).toEqual([])
  })

  it('3D-BOX 预演还没好的那一镜照旧拦：卡不出、不花钱；别的镜不受牵连', async () => {
    const designId = await build()
    await placeOnCanvas(designId)
    previewStillRendering(cardOf(designId, 1).id)

    const blocked = await nomi.assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 1).id] })

    expect(blocked.ok).toBe(false)
    expect(blocked.said).toContain('still rendering')
    expect(nomi.confirm).not.toHaveBeenCalled()
    expect(await nomi.assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 0).id] })).toMatchObject({ ok: true })
    expect(rowsOnCard().map(row => row.id)).toEqual(['shot:shot-1'])
  })
})
