import type { Meta, StoryObj } from '@storybook/react-vite'
import { NomiLoadingMark } from '../../src/design/loadingMark'

const meta = {
  component: NomiLoadingMark,
  args: {
    size: 24,
  },
} satisfies Meta<typeof NomiLoadingMark>

export default meta
type Story = StoryObj<typeof meta>

export const Loading: Story = { args: { label: '加载素材' } }
export const AssetLibraryGenerating: Story = { args: { label: '素材正在生成' } }
