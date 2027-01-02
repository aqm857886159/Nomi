import type { Meta, StoryObj } from '@storybook/react-vite'
import { HoverCardTrigger } from '../../src/design/hoverCard'

const meta = {
  component: HoverCardTrigger,
  args: {
    children: '素材预览',
  },
} satisfies Meta<typeof HoverCardTrigger>

export default meta
type Story = StoryObj<typeof meta>

export const Trigger: Story = { args: {} }
