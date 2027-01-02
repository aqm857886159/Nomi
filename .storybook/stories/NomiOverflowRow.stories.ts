import type { Meta, StoryObj } from '@storybook/react-vite'
import { createElement } from 'react'
import { fn } from 'storybook/test'
import { WorkbenchButton } from '../../src/design/actions'
import { NomiOverflowRow } from '../../src/design/NomiOverflowRow'

const meta = {
  component: NomiOverflowRow,
  args: {
    overflowLabel: '更多操作',
    groups: [
      {
        id: 'assets',
        items: [
          {
            id: 'import',
            node: createElement(WorkbenchButton, { children: '导入' }),
            menuItem: { label: '导入', onSelect: fn() },
          },
        ],
      },
    ],
    overflowItems: [{ id: 'rename', label: '重命名', onSelect: fn() }],
  },
} satisfies Meta<typeof NomiOverflowRow>

export default meta
type Story = StoryObj<typeof meta>

export const AssetActions: Story = { args: {} }
