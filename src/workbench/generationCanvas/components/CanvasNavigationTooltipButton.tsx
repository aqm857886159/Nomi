import React, { type JSX } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger, WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'

type CanvasNavigationTooltipButtonProps = Omit<
  React.ComponentProps<typeof WorkbenchButton>,
  'aria-label' | 'title'
> & {
  label: string
  tooltip?: string
  wrapperRef?: React.Ref<HTMLSpanElement>
  wrapperDataZoomPercent?: boolean
}

export const CanvasNavigationTooltipButton = React.forwardRef<HTMLButtonElement, CanvasNavigationTooltipButtonProps>(
  function CanvasNavigationTooltipButton(
    {
      label,
      tooltip = label,
      children,
      disabled,
      className,
      onClick,
      wrapperRef,
      wrapperDataZoomPercent,
      ...buttonProps
    },
    ref,
  ): JSX.Element {
    const handleClick = React.useCallback<React.MouseEventHandler<HTMLButtonElement>>((event) => {
      if (disabled) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      onClick?.(event)
    }, [disabled, onClick])

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            ref={wrapperRef}
            className="inline-flex"
            {...(wrapperDataZoomPercent ? { 'data-canvas-zoom-percent': 'true' } : {})}
          >
            <WorkbenchButton
              {...buttonProps}
              ref={ref}
              className={cn(className, disabled && 'cursor-not-allowed opacity-50')}
              aria-label={label}
              aria-disabled={disabled || undefined}
              onClick={handleClick}
            >
              {children}
            </WorkbenchButton>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    )
  },
)
