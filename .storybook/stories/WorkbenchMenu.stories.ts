import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { fn } from 'storybook/test'
import { WorkbenchButton } from '../../src/design/actions'
import { WorkbenchMenu } from '../../src/design/menu'

const meta = {
  component: WorkbenchMenu,
  args: {
    ariaLabel: '素材操作',
    trigger: createElement(WorkbenchButton, { children: '素材操作' }),
    items: [
      { id: 'rename', label: '重命名', onSelect: fn() },
      { id: 'remove', label: '移除', danger: true, onSelect: fn() },
    ],
  },
} satisfies Meta<typeof WorkbenchMenu>

export default meta
type Story = StoryObj<typeof meta>

export const Dropdown: Story = { args: {} }
