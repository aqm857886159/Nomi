import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiLogoMark } from '../../src/design/identity'

const meta = {
  component: NomiLogoMark,
  args: {
    size: 24,
  },
} satisfies Meta<typeof NomiLogoMark>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = { args: {} }
