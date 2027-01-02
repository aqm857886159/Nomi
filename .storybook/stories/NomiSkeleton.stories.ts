import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiSkeleton } from '../../src/design/status'

const meta = {
  component: NomiSkeleton,
} satisfies Meta<typeof NomiSkeleton>

export default meta
type Story = StoryObj<typeof meta>

export const SingleLine: Story = { args: { lines: 1 } }
export const LoadingList: Story = { args: { lines: 3 } }
