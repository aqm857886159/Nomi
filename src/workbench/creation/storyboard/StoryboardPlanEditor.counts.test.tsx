import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { resolveStoryboardBatchPlanMode } from './exec/storyboardFrameActions'
import { StoryboardBatchButton, StoryboardPlanEditorFooter } from './StoryboardPlanEditorFooter'

it.each(['zh-CN', 'en'])('keeps the batch result visible even with a warning (%s)', async locale => {
  await i18n.changeLanguage(locale)
  const html = renderToStaticMarkup(<StoryboardPlanEditorFooter progress="" done={7} failed={5} issueLabel="warning" />)
  expect(html).toContain('data-batch-counts')
  expect(html).toContain('warning')
  expect(html.replace(/<[^>]*>/g, '')).toContain(locale === 'en' ? 'Done 7 · 5 failed' : '已完成 7 · 失败 5')
  const button = renderToStaticMarkup(<StoryboardBatchButton label={i18n.t('storyboardEditor.batch.generateRemaining', { shots: i18n.t('storyboardEditor.shotCount', { count: 5 }) })}
    onGenerate={vi.fn()} busy batch={{ runnable: [1] }} />)
  expect(button).toContain('data-storyboard-batch')
  expect(button).toContain('disabled')
  expect(button).toContain('5')
})

it.each([
  ['zh-CN', 4, 6, '补 4 张图，出 6 条视频'],
  ['en', 4, 6, 'Generate 4 missing images and 6 videos'],
  ['en', 1, 1, 'Generate 1 missing image and 1 video'],
  ['en', 1, 3, 'Generate 1 missing image and 3 videos'],
] as const)('prints only the planned work in %s for %i images and %i videos', async (locale, images, videos, text) => {
  await i18n.changeLanguage(locale)
  const html = renderToStaticMarkup(<StoryboardPlanEditorFooter progress="" done={0} failed={0} summary={{ images, videos }} />)
  expect(html.replace(/<[^>]*>/g, '')).toBe(text)
  expect(html).not.toContain('<button')
})

it('omits empty exclusions and keeps the batch result visible', () => {
  const footer = (progress: string) => renderToStaticMarkup(<StoryboardPlanEditorFooter progress={progress} done={0} failed={0} />)
  expect(footer('')).not.toContain('data-storyboard-progress')
  expect(footer('')).toContain('data-batch-counts')
  expect(footer('1 缺参考')).toContain('data-storyboard-progress="true">1 缺参考</span>')
})

it.each([
  ['zh-CN', { generating: 6, queued: 2 }, 'storyboardEditor.batch.allBusy'],
  ['zh-CN', {}, 'storyboardEditor.batch.allDone'],
  ['en', { queued: 2 }, 'storyboardEditor.batch.allBusy'],
  ['zh-CN', { generating: 1, missingRequired: 1 }, 'storyboardEditor.footer.generateRemaining'],
] as const)('prints no count when nothing can be sent (%s %o)', async (locale, counts, key) => {
  await i18n.changeLanguage(locale)
  const excluded = { missingRequired: 0, locked: 0, generating: 0, queued: 0, recoverable: 0, ...counts }
  const mode = resolveStoryboardBatchPlanMode({ title: '', shots: [], anchors: [] } as never, 'design', [], excluded, i18n.t.bind(i18n) as never)
  expect(mode.generateLabel).toBe(i18n.t(key))
})
