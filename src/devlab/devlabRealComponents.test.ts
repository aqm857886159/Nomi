import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

describe('devlab 样张优先挂真组件，不手画原生进度条与假时间轴', () => {
  it('VideoEditStage 使用 DesignProgress，不手写原生 <progress>', () => {
    const src = read('src/devlab/designLab/videoNodeNext/VideoEditStage.tsx')
    expect(src).not.toMatch(/<progress\b/)
    expect(src).toContain('DesignProgress')
  })

  it('nodeTimelineInteraction 挂真实 TimelinePanel 与 TimelineStrip，不再手画假时间轴轨道', () => {
    const src = read('src/devlab/nodeTimelineInteraction.tsx')
    expect(src).toContain('TimelinePanel')
    expect(src).toContain('TimelineStrip')
    expect(src).not.toContain('data-preview-timeline')
    expect(src).not.toContain('data-preview-clip')
  })
})
