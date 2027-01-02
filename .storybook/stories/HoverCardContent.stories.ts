import type { Meta, StoryObj } from '@storybook/react-vite'
import { HoverCardContent } from '../../src/design/hoverCard'

const meta = {
  component: HoverCardContent,
  args: {
    children: '海边黄昏 · 预览',
  },
} satisfies Meta<typeof HoverCardContent>

export default meta
type Story = StoryObj<typeof meta>

export const Visible: Story = { args: {} }
