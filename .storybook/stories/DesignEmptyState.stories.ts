import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignEmptyState } from '../../src/design/emptyState'

const meta = {
  component: DesignEmptyState,
  args: {
    title: '还没有素材',
    description: '添加素材后会显示在这里。',
  },
} satisfies Meta<typeof DesignEmptyState>

export default meta
type Story = StoryObj<typeof meta>

export const Panel: Story = { args: {} }
export const Filtered: Story = { args: { title: '未找到素材', description: '试试其他搜索词。', density: 'inline' } }
