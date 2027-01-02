import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { DesignSearchInput } from '../../src/design/searchInput'

const meta = {
  component: DesignSearchInput,
  args: {
    value: '',
    onChange: fn(),
    placeholder: '搜索素材',
    ariaLabel: '搜索素材',
  },
} satisfies Meta<typeof DesignSearchInput>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = { args: {} }
export const WithQuery: Story = { args: { value: '海边' } }
