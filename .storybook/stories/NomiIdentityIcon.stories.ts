import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiIdentityIcon } from '../../src/design/NomiIdentityIcon'

const meta = {
  component: NomiIdentityIcon,
  args: {
    icon: { kind: 'provider', fallback: 'M' },
  },
} satisfies Meta<typeof NomiIdentityIcon>

export default meta
type Story = StoryObj<typeof meta>

export const Fallback: Story = { args: {} }
export const Large: Story = { args: { size: 'lg' } }
