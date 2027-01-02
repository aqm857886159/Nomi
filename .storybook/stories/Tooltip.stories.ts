import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../src/design/tooltip'

const meta = {
  component: Tooltip,
  args: {
    children: [
      createElement(TooltipTrigger, { key: 'trigger' }, '素材详情'),
      createElement(TooltipContent, { key: 'content', children: '查看素材详情' }),
    ],
  },
} satisfies Meta<typeof Tooltip>

export default meta
type Story = StoryObj<typeof meta>

export const HoverOrFocus: Story = { args: {} }
export const Visible: Story = { args: { defaultOpen: true } }
