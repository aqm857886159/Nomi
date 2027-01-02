import type { Meta, StoryObj } from '@storybook/react-vite'
import { DesignTextarea } from '../../src/design/forms'

const meta = {
  component: DesignTextarea,
  args: {
    label: '镜头描述',
    placeholder: '写下画面和动作',
    minRows: 2,
  },
} satisfies Meta<typeof DesignTextarea>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = { args: {} }
export const WithText: Story = { args: { defaultValue: '傍晚，海浪轻拍礁石。' } }
