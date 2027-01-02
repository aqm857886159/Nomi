import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { IconPlus } from '../../src/vendor/tablerIcons'
import { IconActionButton } from '../../src/design/actions'

const meta = {
  component: IconActionButton,
  args: {
    icon: createElement(IconPlus),
    'aria-label': '新增素材',
  },
} satisfies Meta<typeof IconActionButton>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Busy: Story = { args: { loading: true } }
