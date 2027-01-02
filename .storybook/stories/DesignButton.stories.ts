import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignButton } from '../../src/design/actions'

const meta = {
  component: DesignButton,
  args: {
    children: '保存',
  },
} satisfies Meta<typeof DesignButton>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: { variant: 'filled' } }
export const Busy: Story = { args: { loading: true } }
export const Disabled: Story = { args: { disabled: true } }
