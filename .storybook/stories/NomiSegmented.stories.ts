import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { NomiSegmented } from '../../src/design/NomiSegmented'

const meta = {
  component: NomiSegmented,
  args: {
    value: 'all',
    onChange: fn(),
    ariaLabel: '素材类型',
    fit: 'content',
    options: [
      { value: 'all', label: '全部' },
      { value: 'video', label: '视频' },
    ],
  },
} satisfies Meta<typeof NomiSegmented>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = { args: {} }
export const Compact: Story = { args: { density: 'compact' } }
