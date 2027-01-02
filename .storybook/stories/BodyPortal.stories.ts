import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { DesignBadge } from '../../src/design/status'
import { BodyPortal } from '../../src/design/portal'

const meta = {
  component: BodyPortal,
  args: {
    children: createElement(DesignBadge, { children: '已挂到页面根部' }),
  },
} satisfies Meta<typeof BodyPortal>

export default meta
type Story = StoryObj<typeof meta>

export const Portaled: Story = { args: {} }
