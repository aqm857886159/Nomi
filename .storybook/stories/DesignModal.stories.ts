import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { DesignModal } from '../../src/design/overlays'

const meta = {
  component: DesignModal,
  args: {
    title: '素材详情',
    opened: true,
    onClose: fn(),
    centered: true,
    children: '查看这份素材的预览。',
  },
} satisfies Meta<typeof DesignModal>

export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = { args: {} }
export const Closed: Story = { args: { opened: false } }
