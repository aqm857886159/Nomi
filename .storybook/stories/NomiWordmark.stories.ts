import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiWordmark } from '../../src/design/identity'

const meta = {
  component: NomiWordmark,
  args: {
    fontSize: 26,
  },
} satisfies Meta<typeof NomiWordmark>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = { args: {} }
