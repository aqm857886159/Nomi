// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { EditingExamples } from './EditingExamples'
import { EDITING_EXAMPLES, showEditingExamples } from './editingExamplesModel'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('showEditingExamples', () => {
  it('只在项目既无时间轴内容、也无已出片镜头且未回看历史版本时显示', () => {
    expect(showEditingExamples({ hasTimelineContent: false, canvasShotCount: 0, lookingBack: false })).toBe(true)
    expect(showEditingExamples({ hasTimelineContent: true, canvasShotCount: 0, lookingBack: false })).toBe(false)
    expect(showEditingExamples({ hasTimelineContent: false, canvasShotCount: 2, lookingBack: false })).toBe(false)
    expect(showEditingExamples({ hasTimelineContent: false, canvasShotCount: 0, lookingBack: true })).toBe(false)
  })
})

describe('EditingExamples', () => {
  it('展示三张剪辑示例卡，且底部「导入视频或音乐」在最右', () => {
    act(() => root.render(<MantineProvider><EditingExamples /></MantineProvider>))
    const examples = [...host.querySelectorAll<HTMLButtonElement>('button[data-example]')]
    expect(examples.map((button) => button.dataset.example)).toEqual([...EDITING_EXAMPLES, 'sample', 'import'])
    expect(examples.at(-1)?.textContent).toContain(i18n.t('timelinePreview.examples.import'))
    expect(host.querySelector('input[type="file"]')?.getAttribute('accept')).toBe('video/*,image/*,audio/*')
  })

  it('英文界面同步切换标题与最右导入按钮', async () => {
    await i18n.changeLanguage('en')
    act(() => root.render(<MantineProvider><EditingExamples /></MantineProvider>))
    expect(host.querySelector('h1')?.textContent).toBe(i18n.t('timelinePreview.examples.title'))
    expect(host.querySelector<HTMLButtonElement>('button[data-example="import"]')?.textContent).toContain(i18n.t('timelinePreview.examples.import'))
  })
})
