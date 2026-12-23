import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { StoryboardPlanEditorFooter } from './StoryboardPlanEditorFooter'

it.each(['zh-CN', 'en'])('keeps the live result next to Generate Remaining even with a warning (%s)', async locale => {
  await i18n.changeLanguage(locale)
  const html = renderToStaticMarkup(<StoryboardPlanEditorFooter progress="" done={7} failed={5}
    issueLabel="warning" onBack={vi.fn()} onGenerate={vi.fn()} busy={false} runnableCount={5} />)
  const text = html.replace(/<[^>]*>/g, '')
  expect(html).toMatch(/<footer.*data-batch-counts.*data-storyboard-batch.*<\/footer>/)
  expect(text).toContain(locale === 'en' ? 'Done 7 · 5 failed' : '已完成 7 · 失败 5')
  expect(text).toContain(i18n.t('storyboardEditor.footer.generateRemaining'))
})

it('omits empty exclusions and keeps the batch result visible', () => {
  const footer = (progress: string) => renderToStaticMarkup(<StoryboardPlanEditorFooter progress={progress}
    done={0} failed={0} onBack={vi.fn()} onGenerate={vi.fn()} busy={false} runnableCount={2} />)
  const ready = footer('')
  expect(ready).not.toContain('data-storyboard-progress')
  expect(ready).toContain('data-batch-counts')
  expect(ready).toContain('data-storyboard-batch')
  expect(footer('1 缺参考')).toContain('data-storyboard-progress="true">1 缺参考</span>')
})
