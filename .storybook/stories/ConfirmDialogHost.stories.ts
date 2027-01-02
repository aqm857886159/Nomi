import type { Meta, StoryObj } from '@storybook/react-vite'
import { ConfirmDialogHost } from '../../src/design/confirmDialog'

const meta = {
  component: ConfirmDialogHost,
} satisfies Meta<typeof ConfirmDialogHost>

export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = { args: {} }
