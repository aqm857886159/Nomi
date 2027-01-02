import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../src/design/hoverCard'

const meta = {
  component: HoverCard,
  args: {
    children: [
      createElement(HoverCardTrigger, { key: 'trigger' }, '素材预览'),
      createElement(HoverCardContent, { key: 'content' }, '海边黄昏 · 预览'),
    ],
  },
} satisfies Meta<typeof HoverCard>

export default meta
type Story = StoryObj<typeof meta>

export const Hover: Story = { args: {} }
export const Visible: Story = { args: { defaultOpen: true } }
