import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignSlider } from '../../src/design/forms'

const meta = {
  component: DesignSlider,
  args: {
    defaultValue: 45,
    min: 0,
    max: 100,
    'aria-label': '音量',
  },
} satisfies Meta<typeof DesignSlider>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Filled: Story = { args: { filled: true } }
export const Disabled: Story = { args: { disabled: true } }
