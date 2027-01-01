import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import i18n from '../../../../i18n'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import StoryboardShotFrame from '../shotRow/StoryboardShotFrame'
import { autoReferenceFromCanvas } from './storyboardAutoReference'
import { resolveStoryboardBatchPlanMode } from './storyboardFrameActions'
import { batchProgressText, deriveStoryboardBatch, deriveStoryboardRowRuntimes } from './storyboardRowStatus'

const designId = 'rain'
const option = { value: 'doubao-seedance-2.0', modelKey: 'doubao-seedance-2.0', label: 'Video', vendor: 'apimart', kind: 'video' } as ModelOption
const shot = (index: number, prompt: string): PlanShot => ({
  index, prompt, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: index === 1 ? [] : ['umbrella'],
  modelKey: option.modelKey, modelVendor: option.vendor, modeId: index === 1 ? 't2v' : 'i2v',
})
const plan: StoryboardPlan = {
  title: '伞店',
  anchors: [{ id: 'umbrella', kind: 'prop', carrier: 'visual', name: '墨绿折伞', description: '木柄' }],
  shots: [shot(1, '街角的伞店'), shot(2, '撑开墨绿折伞'), shot(3, '墨绿折伞上的雨珠')],
}
const rowsOf = (current: StoryboardPlan, nodes: GenerationCanvasNode[] = []) => deriveStoryboardRowRuntimes({
  plan: current, nodes, designId, imageModelOptions: [], videoModelOptions: [option],
})

describe('分镜共用一张待生成参考卡', () => {
  it.each(['zh-CN', 'en'])('两镜点名同一张卡、三镜进批，出图后两镜都用上真图 (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const rows = rowsOf(plan)
    const batch = deriveStoryboardBatch(rows)
    expect(batch.runnable.map(row => row.shot.index)).toEqual([1, 2, 3])
    expect(batch.excluded.missingRequired).toBe(0)
    expect(batch.countByStatus['waiting-reference']).toBe(2)
    expect(batchProgressText(batch, i18n.t.bind(i18n))).toBe(i18n.t('storyboardEditor.footer.waitingReference', { count: 2 }))
    const mode = resolveStoryboardBatchPlanMode(plan, designId, batch.runnable, batch.excluded, i18n.t.bind(i18n) as never)
    expect(mode.generateLabel).toContain(i18n.t('storyboardEditor.shotCount', { count: 3 }))
    for (const { shot, exec } of rows.slice(1)) {
      expect(shot.referenceBindings).toBeUndefined()
      expect(exec.missingSlots).toEqual([])
      const html = renderToStaticMarkup(<StoryboardShotFrame shot={shot} exec={exec} aspect="16:9" box={{ width: 240, height: 135 }} />)
      expect(html).toContain(i18n.t('storyboardEditor.batch.needsReference', { name: '墨绿折伞' }))
      expect(html).not.toContain('workbench-danger')
    }
    const url = 'nomi-local://asset/umbrella.png'
    const card: GenerationCanvasNode = {
      id: 'card', kind: 'image', title: '墨绿折伞', position: { x: 0, y: 0 }, status: 'success',
      meta: { storyboardDesignId: designId, anchorId: 'umbrella', referenceSheet: true },
      result: { type: 'image', id: 'result', url, createdAt: 1 },
    }
    const after = rowsOf(autoReferenceFromCanvas(plan, designId, [card], []), [card])
    expect(after.map(row => row.exec.status)).toEqual(['ready', 'ready', 'ready'])
    expect(after.slice(1).map(row => row.shot.referenceBindings?.image_ref?.[0]?.url)).toEqual([url, url])
  })

  it('只有记录、用户已移除、卡名被更长的名字覆盖、模式缺别的槽都不能冒充已绑定', () => {
    const named = plan.shots[1]!
    const rows = rowsOf({ ...plan,
      anchors: [...plan.anchors, { ...plan.anchors[0]!, name: '墨绿折伞店', carrier: 'text', id: 'shop' }],
      shots: [shot(2, '街角'), { ...shot(3, named.prompt), autoReferenced: ['umbrella'] }, shot(4, '墨绿折伞店门口'), { ...shot(5, named.prompt), modeId: 'firstlast' }],
    })
    expect(rows.map(row => row.exec.missingSlots[0]?.kind)).toEqual(['image_ref', 'image_ref', 'image_ref', 'first_frame'])
    expect(deriveStoryboardBatch(rows).runnable).toHaveLength(0)
  })
})
