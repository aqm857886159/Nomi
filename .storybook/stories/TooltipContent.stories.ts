import type { Meta, StoryObj } from '@storybook/react-vite'
import { TooltipContent } from '../../src/design/tooltip'

const meta = {
  component: TooltipContent,
  args: {
    children: '查看素材详情',
  },
} satisfies Meta<typeof TooltipContent>

export default meta
type Story = StoryObj<typeof meta>

export const SingleLine: Story = { args: {} }
export const MultiLine: Story = { args: { children: '查看素材详情\n打开素材预览' } }
