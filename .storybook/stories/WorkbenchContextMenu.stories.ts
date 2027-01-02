import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { fn } from 'storybook/test'
import { WorkbenchButton } from '../../src/design/actions'
import { WorkbenchContextMenu } from '../../src/design/menu'

const meta = {
  component: WorkbenchContextMenu,
  args: {
    ariaLabel: '素材操作',
    children: createElement(WorkbenchButton, { children: '右击打开菜单' }),
    items: [{ id: 'rename', label: '重命名', onSelect: fn() }],
  },
} satisfies Meta<typeof WorkbenchContextMenu>

export default meta
type Story = StoryObj<typeof meta>

export const RightClick: Story = { args: {} }
