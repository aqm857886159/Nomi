import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { DesignBadge } from '../../src/design/status'
import { AnchoredPopover } from '../../src/design/AnchoredPopover'

const meta = {
  component: AnchoredPopover,
  args: {
    children: createElement(DesignBadge, { children: '浮层内容' }),
    initialFocus: false,
  },
} satisfies Meta<typeof AnchoredPopover>

export default meta
type Story = StoryObj<typeof meta>

export const Visible: Story = { args: {} }
