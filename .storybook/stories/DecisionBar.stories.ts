import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { DecisionBar } from '../../src/design/decisionBar'

const meta = {
  component: DecisionBar,
  args: {
    primaryLabel: '保存',
    onPrimary: fn(),
    cancelLabel: '取消',
    onCancel: fn(),
  },
} satisfies Meta<typeof DecisionBar>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Saving: Story = { args: { primaryLoading: true } }
export const Danger: Story = { args: { primaryLabel: '删除', tone: 'danger' } }
