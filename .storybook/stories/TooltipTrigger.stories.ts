import type { Meta, StoryObj } from '@storybook/react-vite'
import { TooltipTrigger } from '../../src/design/tooltip'

const meta = {
  component: TooltipTrigger,
  args: {
    children: '素材详情',
  },
} satisfies Meta<typeof TooltipTrigger>

export default meta
type Story = StoryObj<typeof meta>

export const HoverOrFocus: Story = { args: {} }
