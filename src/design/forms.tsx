import type { ComponentProps, JSX, ReactNode } from 'react'
import {
  Checkbox,
  NumberInput,
  SegmentedControl,
  Slider,
  Switch,
  TextInput,
  Textarea,
  type CheckboxProps,
  type NumberInputProps,
  type SegmentedControlProps,
  type SliderProps,
  type SwitchProps,
  type TextInputProps,
  type TextareaProps,
} from '@mantine/core'
import { cn } from '../utils/cn'

export type DesignCheckboxProps = CheckboxProps
export type DesignTextInputProps = TextInputProps
export type DesignTextareaProps = TextareaProps
export type DesignNumberInputProps = NumberInputProps
export type DesignSegmentedControlProps = SegmentedControlProps
export type DesignSwitchProps = SwitchProps
export type DesignSliderProps = Omit<SliderProps, 'aria-label' | 'classNames' | 'size' | 'thumbSize'> & {
  'aria-label': string
  /** 走过的那一截涂实、白钮：属性里「这个值有多少」用它；只指位置的（缩放）不用。 */
  filled?: boolean
}

export function DesignCheckbox({ className, radius = 'sm', ...props }: DesignCheckboxProps): JSX.Element {
  return <Checkbox {...props} className={cn('text-body-sm', className)} radius={radius} />
}

export function DesignTextInput({ className, radius = 'sm', ...props }: DesignTextInputProps): JSX.Element {
  return <TextInput {...props} className={cn('text-body-sm', className)} radius={radius} />
}

export function DesignTextarea({ className, radius = 'sm', autosize = true, ...props }: DesignTextareaProps): JSX.Element {
  return <Textarea {...props} autosize={autosize} className={cn('text-body-sm', className)} radius={radius} />
}

export function DesignNumberInput({ className, radius = 'sm', ...props }: DesignNumberInputProps): JSX.Element {
  return <NumberInput {...props} className={cn('text-body-sm', className)} radius={radius} />
}

export function DesignSegmentedControl({
  className,
  radius = 'sm',
  ...props
}: DesignSegmentedControlProps): JSX.Element {
  return <SegmentedControl {...props} className={cn('text-body-sm', className)} radius={radius} />
}

/** 开着 = 实底：浅色近黑、深色近白。跟着主题主色走的话，深色下开和关是两档几乎一样的灰，只能靠圆点在哪边认。 */
export function DesignSwitch({ className, ...props }: DesignSwitchProps): JSX.Element {
  return (
    <Switch
      color="var(--nomi-ink)"
      {...props}
      className={cn('text-body-sm', className)}
      classNames={{ track: '[input:checked+&]:[--switch-thumb-bg:var(--nomi-paper)]' }}
    />
  )
}

/** 刚被改过的数：原来的划掉，新的写在后面，淡蓝底。 */
export const CHANGED_VALUE_TONE = 'bg-nomi-accent-soft text-[color-mix(in_srgb,var(--nomi-accent)_75%,var(--nomi-ink))]'
export function DesignChangedValue({ was, className, children }: { was: string; className?: string; children: ReactNode }): JSX.Element {
  return <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-field px-1.5 py-px font-semibold tabular-nums', CHANGED_VALUE_TONE, className)} data-changed-value="true">
    <s className="font-normal opacity-80">{was}</s>{children}
  </span>
}

/** 「100%」：看着是个数，点进去能打字。回车或点到别处才算数，认不出就回到原来的数。`was` = 刚从多少改过来，不给就是没改过。 */
export function DesignPercentInput({ value, was, className, onCommit, ...props }: Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onBlur' | 'onKeyDown'> & {
  value: number
  was?: number
  onCommit: (percent: number) => void
}): JSX.Element {
  const changed = was !== undefined && was !== value
  const input = (
    <input
      {...props}
      key={value}
      inputMode="numeric"
      defaultValue={`${value}%`}
      className={cn('w-[52px] shrink-0 rounded-field border-0 bg-transparent p-0 text-right text-body-sm tabular-nums text-nomi-ink outline-none enabled:hover:bg-nomi-ink-05 focus:bg-nomi-ink-05 disabled:opacity-40', className, changed && 'ml-0 w-auto text-inherit [field-sizing:content]')}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
      onBlur={({ currentTarget: input }) => {
        const typed = /^\s*(\d+)\s*%?\s*$/.exec(input.value)
        input.value = `${value}%`
        if (typed && Number(typed[1]) !== value) onCommit(Number(typed[1]))
      }}
    />
  )
  return changed ? <DesignChangedValue was={String(was)} className={cn('min-w-[52px] justify-end text-body-sm', className)}>{input}</DesignChangedValue> : input
}

/** 滑杆：2 像素细轨加一个 12 的圆钮，整条 24 高都按得到。宽度经 className 给；两头各留半颗钮，推到底也不碰旁边的字；数值自己写在旁边，不弹气泡。 */
export function DesignSlider({ className, label = null, filled = false, 'aria-label': ariaLabel, ...props }: DesignSliderProps): JSX.Element {
  return (
    <Slider
      {...props}
      // Mantine 不把「禁用」写在最外层，变灰要靠它。
      data-disabled={props.disabled || undefined}
      label={label}
      thumbLabel={ariaLabel}
      size={filled ? 4 : 2}
      thumbSize={filled ? 14 : 12}
      className={cn('h-6 min-w-0 justify-center data-[disabled]:opacity-40', !filled && 'mx-1.5', className)}
      classNames={{
        trackContainer: 'h-6',
        track: filled ? 'before:bg-nomi-ink-10' : 'before:bg-nomi-ink-20',
        bar: filled ? 'bg-nomi-ink' : 'bg-transparent',
        thumb: cn('border-0 data-[disabled]:flex', filled ? 'bg-nomi-media-ink shadow-nomi-sm ring-1 ring-nomi-ink-20' : 'bg-nomi-ink'),
      }}
    />
  )
}
