import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignNumberInput, DesignSlider, NomiSegmented } from '../../../../design'
import { textEntryKey } from '../../../../design/textEntry'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { displayedAmount, fitsRange, nearestInRange, rawRangeValue, type ParameterRange } from './parameterPresentation'
import { isCompleteNumericDraft } from './numericDraft'

/**
 * 拖动时只改本地读数，松手只存一次。手敲的数怎么离开都算数（回车、移开焦点、参数面板或浮层在外面被按下时整个卸掉），
 * 只有 Esc 作罢；一次敲完只写一次，撤销一步。超出范围的落到最近能用的那个。
 */
export function ParameterRangeInput({ name, label, detail, range, value, onCommit }: {
  name: string
  label: string
  detail?: React.ReactNode
  range: ParameterRange
  value: string
  onCommit: (next: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [drag, setDrag] = React.useState<number | null>(null)
  const [draft, setDraft] = React.useState<number | string | null>(null)
  const remembered = React.useRef<number | undefined>(undefined)
  // 敲了还没存的那一串。存或作罢都清掉，所以离开焦点和卸掉两条路只会有一条写进去。
  const pending = React.useRef<number | string | null>(null)
  const { min, max, step, auto, initial } = range
  const automatic = auto !== undefined && value === auto
  const autoLabel = auto === '' ? translateModelDisplayText('跟随原片') : t('generationCommon.parameters.auto')
  const read = automatic ? undefined : displayedAmount(range, value)
  const current = read !== undefined && fitsRange(read, range) ? read : undefined
  const typed = draft !== null && isCompleteNumericDraft(String(draft)) ? Number(draft) : undefined
  const valid = typed !== undefined && fitsRange(typed, range)
  const amount = drag ?? (valid ? typed : current)
  const caption = amount === undefined ? undefined : range.choices?.[Math.round((amount - min) / step)]?.caption
  const hint = t('generationCommon.parameters.numericRange', { min, max, step })
  const save = (n: number) => {
    const raw = rawRangeValue(range, n)
    if (!automatic && n !== current && raw !== undefined) onCommit(raw)
  }
  const settle = () => {
    const text = pending.current === null ? '' : String(pending.current)
    pending.current = null
    if (isCompleteNumericDraft(text)) save(nearestInRange(range, Number(text)))
  }
  // 容器在外面 pointerdown 那一刻卸掉输入框，浏览器来不及发 blur：卸掉时补存。要赶在随后的 click 读值之前，所以用 layout。
  const settleOnLeave = React.useRef(settle)
  settleOnLeave.current = settle
  React.useLayoutEffect(() => () => settleOnLeave.current(), [])
  return (
    <div className="min-w-0" data-parameter-range={name}
      data-parameter-auto-tier={auto === undefined ? undefined : name}
      data-auto-selected={auto === undefined ? undefined : String(automatic)}>
      <div className="flex min-w-0 items-center gap-2" data-parameter-range-header>
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-caption leading-snug text-nomi-ink-80">
          <span>{label}</span>
          {detail}
        </div>
        {auto !== undefined && (
          <NomiSegmented
            ariaLabel={label}
            value={automatic ? 'automatic' : ''}
            options={[{ value: 'automatic', label: autoLabel,
              title: automatic ? t('generationCommon.parameters.useFixedValue') : autoLabel }]}
            density="row"
            fit="content"
            allowReselect
            selectionRole="toggle"
            onChange={() => {
              if (automatic) {
                const last = remembered.current
                const raw = rawRangeValue(range, last !== undefined && fitsRange(last, range) ? last : initial)
                if (raw !== undefined) onCommit(raw)
              } else {
                remembered.current = current
                onCommit(auto)
              }
            }}
          />
        )}
        <DesignNumberInput
          size="xs"
          variant="unstyled"
          className="w-20 shrink-0"
          classNames={{ input: 'h-[18px] min-h-0 rounded-field bg-transparent px-0 text-right text-caption leading-none tabular-nums text-nomi-ink-80 enabled:cursor-text enabled:hover:bg-nomi-ink-05 focus:bg-nomi-ink-05 focus:ring-1 focus:ring-inset focus:ring-nomi-ink-40 disabled:bg-transparent' }}
          aria-label={label}
          error={draft !== null && !valid}
          title={hint}
          placeholder="—"
          value={drag ?? draft ?? current ?? ''}
          disabled={automatic}
          min={min}
          max={max}
          step={step}
          hideControls
          clampBehavior="none"
          onFocus={event => event.currentTarget.select()}
          onChange={next => {
            pending.current = next
            setDraft(next)
          }}
          onKeyDown={event => {
            const action = textEntryKey(event)
            if (!action) return
            event.stopPropagation()
            event.preventDefault()
            if (action === 'cancel') pending.current = null
            event.currentTarget.blur()
          }}
          onBlur={() => {
            settle()
            setDraft(null)
          }}
        />
      </div>
      <DesignSlider
        filled="thin"
        aria-label={label}
        value={amount ?? min}
        disabled={automatic}
        min={min}
        max={max}
        step={step}
        onChange={setDrag}
        onChangeEnd={n => {
          setDrag(null)
          save(n)
        }}
      />
      {caption && <div className="pt-1 text-caption text-nomi-ink-60" data-value-caption>{translateModelDisplayText(caption)}</div>}
      {draft !== null && !valid && <div role="status" className="pt-1 text-micro text-nomi-warning">{hint}</div>}
    </div>
  )
}
