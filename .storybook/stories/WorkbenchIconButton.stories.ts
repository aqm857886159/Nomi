import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { IconSearch } from '../../src/vendor/tablerIcons'
import { WorkbenchIconButton } from '../../src/design/actions'

const meta = {
  component: WorkbenchIconButton,
  args: {
    icon: createElement(IconSearch),
    label: '搜索素材',
  },
} satisfies Meta<typeof WorkbenchIconButton>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = { args: {} }
export const Disabled: Story = { args: { disabled: true } }
