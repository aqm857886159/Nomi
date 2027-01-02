import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignChangedValue } from '../../src/design/forms'

const meta = {
  component: DesignChangedValue,
  args: {
    was: '100%',
    children: '125%',
  },
} satisfies Meta<typeof DesignChangedValue>

export default meta
type Story = StoryObj<typeof meta>

export const Changed: Story = { args: {} }
