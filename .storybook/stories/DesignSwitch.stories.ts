import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignSwitch } from '../../src/design/forms'

const meta = {
  component: DesignSwitch,
  args: {
    label: '自动保存',
  },
} satisfies Meta<typeof DesignSwitch>

export default meta
type Story = StoryObj<typeof meta>

export const Off: Story = { args: {} }
export const On: Story = { args: { defaultChecked: true } }
export const Disabled: Story = { args: { disabled: true } }
