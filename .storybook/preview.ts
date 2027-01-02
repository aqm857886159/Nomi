import { createElement } from 'react'
import type { Preview } from '@storybook/react-vite'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '../src/theme/nomi-tokens.css'
import { HoverCard, HoverCardTrigger, HoverCardContent } from '../src/design/hoverCard'
import { NomiPreviewHost } from '../src/design/previewHost'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../src/design/tooltip'

const preview = {
  parameters: { layout: 'centered' },
  decorators: [
    (Story, { component }) => {
      let content = createElement(Story)

      if (component === TooltipTrigger || component === TooltipContent) {
        content = createElement(
          Tooltip,
          {
            defaultOpen: component === TooltipContent,
          },
          component === TooltipContent ? createElement(TooltipTrigger, null, '素材详情') : null,
          content,
        )
      }

      if (component === HoverCardTrigger || component === HoverCardContent) {
        content = createElement(
          HoverCard,
          {
            defaultOpen: component === HoverCardContent,
          },
          component === HoverCardContent ? createElement(HoverCardTrigger, null, '素材详情') : null,
          content,
        )
      }

      return createElement(NomiPreviewHost, null, createElement(TooltipProvider, null, content))
    },
  ],
} satisfies Preview

export default preview
