import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignCheckbox } from '../../src/design/forms'

const meta = {
  component: DesignCheckbox,
  args: {
    label: '保留原文件',
  },
} satisfies Meta<typeof DesignCheckbox>

export default meta
type Story = StoryObj<typeof meta>

export const Unchecked: Story = { args: {} }
export const Checked: Story = { args: { defaultChecked: true } }
export const Indeterminate: Story = { args: { indeterminate: true } }
export const Disabled: Story = { args: { disabled: true } }
