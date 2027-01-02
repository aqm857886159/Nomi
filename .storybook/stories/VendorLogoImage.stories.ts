import type { Meta, StoryObj } from '@storybook/react-vite'
import { VENDOR_LOGOS } from '../../src/assets/vendor-logos'
import { VendorLogoImage } from '../../src/design/vendorLogoImage'

const meta = {
  component: VendorLogoImage,
  args: {
    src: VENDOR_LOGOS.runway,
  },
} satisfies Meta<typeof VendorLogoImage>

export default meta
type Story = StoryObj<typeof meta>

export const LocalLogo: Story = { args: {} }
