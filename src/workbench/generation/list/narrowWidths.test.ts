import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

it('clamps both list card variants and their virtual row wrapper', () => {
  const card = source('./GenerationListCard.tsx')
  const view = source('./GenerationListView.tsx')

  expect(card.split('w-[min(256px,100%)]')).toHaveLength(3)
  expect(card).not.toContain('w-[256px]')
  expect(view).toContain(
    'style={{ width: CARD_WIDTH }} className="min-w-0 max-w-full shrink-0"',
  )
})

it('keeps whiteboard panel widths within viewport and parent bounds', () => {
  const drawing = source('../../generationCanvas/nodes/whiteboard/WhiteboardDrawingTool.tsx')
  const library = source('../../generationCanvas/nodes/whiteboard/WhiteboardLibraryPanel.tsx')
  const toolbar = source('../../generationCanvas/nodes/whiteboard/WhiteboardEditingToolbar.tsx')

  expect(drawing).toContain('w-[min(360px,calc(100vw-16px))] max-w-full')
  expect(drawing).toContain('w-[min(300px,calc(100vw-16px))] max-w-full')
  expect(library).toContain('h-[280px] min-w-0 w-full max-w-[360px]')
  expect(library).not.toContain('min-h-0 min-w-[320px] shrink-0')
  expect(toolbar).toContain('max-w-[min(560px,calc(100vw-16px),100%)]')
})
