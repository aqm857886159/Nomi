import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../src/design/tooltip'

const meta = {
  component: TooltipProvider,
  args: {
    delayDuration: 300,
    children: createElement(
      Tooltip,
      null,
      createElement(TooltipTrigger, null, '素材详情'),
      createElement(TooltipContent, { children: '查看素材详情' }),
    ),
  },
} satisfies Meta<typeof TooltipProvider>

export default meta
type Story = StoryObj<typeof meta>

export const WithTooltip: Story = { args: {} }
