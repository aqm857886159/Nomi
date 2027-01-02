import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { NomiStepper } from '../../src/design/identity'

const meta = {
  component: NomiStepper,
  args: {
    value: 'generation',
    onChange: fn(),
    meta: { generation: '2/5' },
  },
} satisfies Meta<typeof NomiStepper>

export default meta
type Story = StoryObj<typeof meta>

export const Generating: Story = { args: {} }
export const Compact: Story = { args: { hideMeta: true } }
