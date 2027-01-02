import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignBadge } from '../../src/design/status'

const meta = {
  component: DesignBadge,
} satisfies Meta<typeof DesignBadge>

export default meta
type Story = StoryObj<typeof meta>

export const Neutral: Story = { args: { children: '待生成' } }
export const Generating: Story = { args: { children: '正在生成', tone: 'info' } }
export const Ready: Story = { args: { children: '完成', tone: 'success' } }
export const Warning: Story = { args: { children: '待确认', tone: 'warning' } }
export const Failed: Story = { args: { children: '失败', tone: 'danger' } }
