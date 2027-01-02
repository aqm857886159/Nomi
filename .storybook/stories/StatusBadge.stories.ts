import type { Meta, StoryObj } from '@storybook/react-vite'
import { StatusBadge } from '../../src/design/status'

const meta = {
  component: StatusBadge,
} satisfies Meta<typeof StatusBadge>

export default meta
type Story = StoryObj<typeof meta>

export const Neutral: Story = { args: { children: '未设置' } }
export const Checking: Story = { args: { children: '验证中', tone: 'info' } }
export const Connected: Story = { args: { children: '已连接', tone: 'success' } }
export const Warning: Story = { args: { children: '将过期', tone: 'warning' } }
export const Failed: Story = { args: { children: '连接失败', tone: 'danger' } }
