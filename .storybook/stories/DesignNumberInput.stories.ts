import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignNumberInput } from '../../src/design/forms'

const meta = {
  component: DesignNumberInput,
  args: {
    label: '输出数量',
    defaultValue: 2,
    min: 1,
    max: 6,
  },
} satisfies Meta<typeof DesignNumberInput>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Invalid: Story = { args: { error: '超出范围' } }
