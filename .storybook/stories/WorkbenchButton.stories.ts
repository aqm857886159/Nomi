import type { Meta, StoryObj } from '@storybook/react-vite'
import { WorkbenchButton } from '../../src/design/actions'

const meta = {
  component: WorkbenchButton,
  args: {
    children: '生成',
    variant: 'primary',
  },
} satisfies Meta<typeof WorkbenchButton>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Generating: Story = { args: { loading: true } }
export const Disabled: Story = { args: { disabled: true } }
