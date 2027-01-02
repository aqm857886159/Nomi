import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignProgress } from '../../src/design/status'

const meta = {
  component: DesignProgress,
  args: {
    'aria-label': '生成进度',
  },
} satisfies Meta<typeof DesignProgress>

export default meta
type Story = StoryObj<typeof meta>

export const InProgress: Story = { args: { value: 45 } }
export const Complete: Story = { args: { value: 100 } }
