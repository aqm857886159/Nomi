import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { NomiSelect } from '../../src/design/NomiSelect'

const meta = {
  component: NomiSelect,
  args: {
    value: 'wide',
    onChange: fn(),
    ariaLabel: '画幅',
    options: [
      { value: 'wide', label: '16:9' },
      { value: 'square', label: '1:1' },
    ],
  },
} satisfies Meta<typeof NomiSelect>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Disabled: Story = { args: { disabled: true } }
