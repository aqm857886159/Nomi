import type { JSX } from 'react'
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
export type DesignSliderProps = Omit<SliderProps, 'aria-label' | 'classNames' | 'size' | 'thumbSize'> & { 'aria-label': string }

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

export function DesignSwitch({ className, ...props }: DesignSwitchProps): JSX.Element {
  return <Switch {...props} className={cn('text-body-sm', className)} />
}

/** 滑杆：2 像素细轨加一个 12 的圆钮，整条 24 高都按得到。宽度经 className 给；两头各留半颗钮，推到底也不碰旁边的字；数值自己写在旁边，不弹气泡。 */
export function DesignSlider({ className, label = null, 'aria-label': ariaLabel, ...props }: DesignSliderProps): JSX.Element {
  return (
    <Slider
      {...props}
      // Mantine 不把「禁用」写在最外层，变灰要靠它。
      data-disabled={props.disabled || undefined}
      label={label}
      thumbLabel={ariaLabel}
      size={2}
      thumbSize={12}
      className={cn('mx-1.5 h-6 min-w-0 justify-center data-[disabled]:opacity-40', className)}
      classNames={{
        trackContainer: 'h-6',
        track: 'before:bg-nomi-ink-20',
        bar: 'bg-transparent',
        thumb: 'border-0 bg-nomi-ink data-[disabled]:flex',
      }}
    />
  )
}
