import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { DesignPercentInput } from '../../src/design/forms'

const meta = {
  component: DesignPercentInput,
  args: {
    value: 125,
    onCommit: fn(),
    'aria-label': '缩放',
  },
} satisfies Meta<typeof DesignPercentInput>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Changed: Story = { args: { was: 100 } }
