import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiBrand } from '../../src/design/identity'

const meta = {
  component: NomiBrand,
} satisfies Meta<typeof NomiBrand>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = { args: {} }
export const Compact: Story = { args: { markSize: 20, wordSize: 14 } }
