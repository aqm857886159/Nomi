import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignTextInput } from '../../src/design/forms'

const meta = {
  component: DesignTextInput,
  args: {
    label: '素材名称',
    placeholder: '输入名称',
  },
} satisfies Meta<typeof DesignTextInput>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = { args: {} }
export const Invalid: Story = { args: { error: '请输入素材名称' } }
