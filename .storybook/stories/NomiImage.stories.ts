import type { Meta, StoryObj } from '@storybook/react-vite'
import figure from '../../src/design/assets/brand-figure-body.webp'
import { NomiImage } from '../../src/design/media'

const meta = {
  component: NomiImage,
  args: {
    alt: 'Nomi 品牌形象',
  },
} satisfies Meta<typeof NomiImage>

export default meta
type Story = StoryObj<typeof meta>

export const Loaded: Story = { args: { src: figure, width: 120 } }
export const Unavailable: Story = { args: { fallbackLabel: '预览图暂不可用' } }
