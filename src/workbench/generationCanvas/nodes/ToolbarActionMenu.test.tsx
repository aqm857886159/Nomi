// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, expectTypeOf, it, vi } from 'vitest'
import {
  ToolbarActionMenu,
  ToolbarActionPanel,
  type ToolbarActionMenuProps,
} from './ToolbarActionMenu'

vi.mock('../../../design/menu', async original => ({
  ...await original<typeof import('../../../design/menu')>(),
  WorkbenchMenu: () => null,
}))

it('requires items and excludes obsolete menu variants', () => {
  type Removed = 'primary' | 'panel' | 'iconOnly' | 'onOpen'
  expectTypeOf<Extract<keyof ToolbarActionMenuProps, Removed>>()
    .toEqualTypeOf<never>()
  expectTypeOf<ToolbarActionMenuProps['items']>().not.toBeUndefined()
  expectTypeOf<ToolbarActionPanelType>().toBeFunction()
})

type ToolbarActionPanelType = typeof ToolbarActionPanel

it('renders one labelled menu trigger', () => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <ToolbarActionMenu
      id="fixture"
      icon={<i />}
      label="Actions"
      menuLabel="Available actions"
      items={[]}
      hideChevron
    />,
  )

  expect(container.querySelectorAll('button')).toHaveLength(1)
  const trigger = container.querySelector('button')!
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.getAttribute('aria-label')).toBe('Actions')
  expect(trigger.textContent).toBe('Actions')
  expect(container.querySelector('[data-toolbar-split]')).toBeNull()
  expect(trigger.querySelector('svg')).toBeNull()
})
