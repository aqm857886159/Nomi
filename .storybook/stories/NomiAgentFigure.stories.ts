import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiAgentFigure } from '../../src/design/identity'

const meta = {
  component: NomiAgentFigure,
  args: {
    place: 'corner',
  },
} satisfies Meta<typeof NomiAgentFigure>

export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = { args: { pose: 'idle' } }
export const Unread: Story = { args: { pose: 'unread' } }
export const Running: Story = { args: { pose: 'running' } }
export const NeedsConfirm: Story = { args: { pose: 'needs-confirm' } }
export const Done: Story = { args: { pose: 'done' } }
export const Failed: Story = { args: { pose: 'failed' } }
