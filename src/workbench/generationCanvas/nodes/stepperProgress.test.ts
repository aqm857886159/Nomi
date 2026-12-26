import { describe, expect, it } from 'vitest'
import { computeGenerationStepperProgress } from './buildContactSheetNode'
import { QUICK_ACTION_META_KEY } from '../quickActions/deriveFromNode'
import { planCanvasGenerationScope } from '../runner/generationScopeFacts'
import { canBatchRetryNode, canRetryNode } from '../components/groupGenerate'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const mediaNode = (overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: 'n-default',
  kind: 'image',
  title: 'shot',
  prompt: 'scene',
  position: { x: 0, y: 0 },
  status: 'idle',
  meta: {},
  ...overrides,
})

const completedShot = (id: string, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => mediaNode({
  id,
  status: 'success',
  result: { id, type: 'image', url: `nomi-local://asset/p/${id}.png`, createdAt: 1 },
  ...extra,
})

describe('computeGenerationStepperProgress & retry-failed consistency (Items 69 & 41/u3-55)', () => {
  it('excludes idle quick-action derived cards and contact-sheet overview cards from inflating the denominator', () => {
    const shot1 = completedShot('s1')
    expect(computeGenerationStepperProgress([shot1])).toBe('1/1')

    const upscaleIdle = mediaNode({
      id: 'upscale-1',
      meta: { [QUICK_ACTION_META_KEY]: { id: 'upscale', sourceNodeId: 's1' } },
    })
    const outpaintIdle = mediaNode({
      id: 'outpaint-1',
      meta: { [QUICK_ACTION_META_KEY]: { id: 'outpaint', sourceNodeId: 's1', promptReady: true } },
    })
    const contactSheet = mediaNode({
      id: 'sheet-1',
      status: 'success',
      result: { id: 'contact-sheet-100', type: 'image', url: 'nomi-local://asset/p/sheet.png', createdAt: 2 },
      meta: { source: 'contact-sheet' },
    })
    const legacyContactSheet = mediaNode({
      id: 'sheet-old',
      status: 'idle',
      result: { id: 'contact-sheet-99', type: 'image', url: 'nomi-local://asset/p/old-sheet.png', createdAt: 1 },
    })

    expect(computeGenerationStepperProgress([shot1, upscaleIdle, outpaintIdle, contactSheet, legacyContactSheet])).toBe('1/1')
  })

  it('keeps 4/4 on regenerate failure and legacy status=error with good result, while still counting blank error/idle shots as incomplete', () => {
    const shots = [
      completedShot('s1'),
      completedShot('s2'),
      completedShot('s3', { status: 'error', error: 'HTTP 500' }), // legacy snapshot with good image
      completedShot('s4', { status: 'success', error: 'HTTP 500' }), // new preserved-success regenerate failure
    ]
    expect(computeGenerationStepperProgress(shots)).toBe('4/4')

    const blankFailed = mediaNode({ id: 's5', kind: 'video', status: 'error', error: 'HTTP 500' })
    const blankIdle = mediaNode({ id: 's6', kind: 'video', status: 'idle' })
    expect(computeGenerationStepperProgress([...shots, blankFailed])).toBe('4/5')
    expect(computeGenerationStepperProgress([...shots, blankIdle])).toBe('4/5')
  })

  it('retry-failed batch plan and canRetryNode/canBatchRetryNode include status=success regenerate-failed cards while excluding clean successes', () => {
    const cleanDone = completedShot('clean')
    const regenFailed = completedShot('regen-failed', {
      status: 'success',
      error: 'HTTP 500 upstream error',
      runs: [{ id: 'r2', status: 'error', error: 'HTTP 500 upstream error', startedAt: 2, updatedAt: 2 }],
    })
    const blankFailed = mediaNode({
      id: 'blank-failed',
      status: 'error',
      error: 'HTTP 500 upstream error',
      runs: [{ id: 'r1', status: 'error', error: 'HTTP 500 upstream error', startedAt: 1, updatedAt: 1 }],
    })

    expect(canRetryNode(cleanDone)).toBe(false)
    expect(canBatchRetryNode(cleanDone)).toBe(false)
    expect(canRetryNode(regenFailed)).toBe(true)
    expect(canBatchRetryNode(regenFailed)).toBe(true)
    expect(canRetryNode(blankFailed)).toBe(true)
    expect(canBatchRetryNode(blankFailed)).toBe(true)

    const plan = planCanvasGenerationScope('retry-failed', ['clean', 'regen-failed', 'blank-failed'], {
      nodes: [cleanDone, regenFailed, blankFailed],
      edges: [],
    })
    expect(plan.members).toEqual(['regen-failed', 'blank-failed'])
  })
})
