import React from 'react'
import { IconCheck, IconPlus, IconPlayerStop, IconVolume, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { tabbable } from 'tabbable'
import { DesignTextInput, NomiSelect, WorkbenchIconButton } from '../../../../design'
import { NOMI_SELECT_WHOLE_ROWS } from '../../../../design/NomiSelect'
import { isImeComposing, textEntryKey } from '../../../../design/textEntry'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import type { DynamicParameterControl } from './parameterControlModel'
import type { ParameterNotice } from './ParameterControlBody'
import { ParameterHelpMark } from './AdvancedSettings'
import { useCommitOnLeave } from './useCommitOnLeave'
import { isValidCustomVoice, voiceMenu } from './voiceControlModel'
import { useVoicePreview, VoicePreviewSampleContext } from './voicePreview'

/** 自填的音色号和手敲的数同一个规矩：能用就算数，不管怎么离开菜单；Esc 作罢，空着或填错保留旧音色。 */
function CustomVoice({ control, initial, focusRequest, canClear, onCommit, close }: {
  control: DynamicParameterControl
  initial: string
  focusRequest: number
  canClear: boolean
  onCommit: (value: string) => void
  close: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState(initial)
  const [composing, setComposing] = React.useState(false)
  const editorRef = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    if (focusRequest && editorRef.current) tabbable(editorRef.current)[0]?.focus()
  }, [focusRequest])
  const valid = isValidCustomVoice(control, draft)
  const invalid = !!draft.trim() && !valid
  const entry = useCommitOnLeave(text => {
    if (isValidCustomVoice(control, text)) onCommit(text.trim())
  })
  // 浮层在自己的捕获阶段按 Esc 收起、把焦点挪走（输入框先 blur），输入框的按键处理轮不到前面：作罢要记在 window 捕获上。
  React.useEffect(() => {
    const dropOnEscape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !isImeComposing(ev) && editorRef.current?.contains(ev.target as Node)) entry.drop()
    }
    window.addEventListener('keydown', dropOnEscape, true)
    return () => window.removeEventListener('keydown', dropOnEscape, true)
  }, [entry])
  const apply = () => {
    if (composing || !valid) return
    entry.settle()
    close()
  }
  return (
    <div ref={editorRef} data-voice-custom className="group mt-1 flex min-h-[38px] items-center gap-1 border-t border-nomi-line-soft px-1 pt-1">
      <DesignTextInput size="xs" className="w-[136px] min-w-0 flex-1" autoComplete="off" spellCheck={false}
        aria-label={t('generationCommon.parameters.ownVoiceId')}
        error={invalid}
        rightSection={canClear ? <ClearVoice onClear={() => { onCommit(''); close() }} /> : undefined}
        rightSectionWidth={canClear ? 28 : undefined}
        rightSectionPointerEvents={canClear ? 'all' : undefined}
        placeholder={t('generationCommon.parameters.ownVoiceId')}
        title={invalid ? t('generationCommon.parameters.invalidVoiceId') : control.placeholder || t('generationCommon.parameters.ownVoiceId')}
        value={draft} onChange={ev => { entry.type(ev.currentTarget.value); setDraft(ev.currentTarget.value) }}
        onBlur={entry.settle}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={ev => {
          const action = textEntryKey(ev)
          if (!action) {
            if (isImeComposing(ev) || composing) ev.stopPropagation()
            return
          }
          ev.stopPropagation()
          if (composing) return
          ev.preventDefault()
          if (action === 'submit') apply()
          else { entry.drop(); close() }
        }}
      />
      <WorkbenchIconButton size="sm" className={draft.trim() ? 'shrink-0' : 'shrink-0 invisible group-focus-within:visible'}
        icon={<IconCheck />} label={t('generationCommon.parameters.useVoiceId')} disabled={!valid || composing} onClick={apply} />
    </div>
  )
}

function ClearVoice({ onClear, voice, selectedRow }: { onClear: () => void; voice?: string; selectedRow?: boolean }) {
  const { t } = useTranslation()
  return <WorkbenchIconButton data-voice-clear size="sm" className="group shrink-0"
    icon={selectedRow ? <>
      <IconCheck className="text-nomi-accent group-hover:hidden group-focus-visible:hidden" />
      <IconX className="hidden group-hover:block group-focus-visible:block" />
    </> : <IconX />}
    label={voice ? t('generationCommon.parameters.clearVoiceNamed', { voice }) : t('generationCommon.parameters.clearVoice')}
    onClick={onClear} />
}

type Props = {
  control: DynamicParameterControl
  meta: Record<string, unknown>
  notice?: ParameterNotice
  onCommit: (next: string) => void
}

export function VoicePicker(props: Props): React.JSX.Element {
  const { control, meta } = props
  // Switching provider/model or replacing its available voices ends this instance's menu, draft and preview.
  const identity = JSON.stringify([meta.modelKey, meta.modelVendor, control.key, control.type, (control.presets?.length ? control.presets : control.options).map(row => row.value)])
  const shown = React.useRef(identity)
  shown.current = identity
  // 型号换掉时旧菜单带着敲到一半的字卸掉：那串字属于旧型号，不写到新型号上。
  return <VoicePickerMenu key={identity} {...props} onCommit={next => { if (shown.current === identity) props.onCommit(next) }} />
}

function VoicePickerMenu({ control, meta, notice, onCommit }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const { options, value, canType, canClear, selected, custom, label } = voiceMenu(control, meta, t)
  const preview = useVoicePreview()
  const localSample = React.useContext(VoicePreviewSampleContext)
  const [longEditRequest, setLongEditRequest] = React.useState(0)
  const longEditing = longEditRequest > 0
  const title = translateModelDisplayText(control.label)
  const searchable = options.length > NOMI_SELECT_WHOLE_ROWS
  const commit = (next: string) => {
    preview.stop()
    onCommit(next)
  }
  // 没指定或自填都不勾预设。只有明确的默认音色才属于名单。
  const rows = options.map(({ raw, ...row }) => {
    const url = localSample(raw)
    const playing = preview.playing === raw
    return {
      ...row, value: 'voice:' + raw,
      leadingAction: url ? (
        <WorkbenchIconButton size="sm" data-voice-preview={raw} aria-pressed={playing}
          icon={playing ? <IconPlayerStop /> : <IconVolume />}
          label={t(playing ? 'generationCommon.parameters.stopVoiceSample' : 'generationCommon.parameters.playVoiceSample', { voice: row.label })}
          onClick={() => preview.toggle(raw, url)} />
      ) : undefined,
      renderTrailingAction: canClear && !searchable && selected?.raw === raw
        ? (close: () => void) => <ClearVoice voice={row.label} selectedRow onClear={() => { commit(''); close() }} />
        : undefined,
    }
  })
  const showEditor = canType && (!searchable || longEditing)
  return (
    <span className="inline-flex min-w-0 shrink-0 items-center" data-voice-picker={control.key}>
      <NomiSelect
        ariaLabel={title + ' · ' + label}
        title={[label, selected?.description].filter(Boolean).join(' · ')}
        value={selected ? 'voice:' + selected.raw : ''}
        placeholder={label}
        options={rows}
        inlineRows
        highlightSelected
        triggerMaxWidth={136}
        searchable={searchable}
        searchPlaceholder={t('generationCommon.parameters.findVoice')}
        onDropdownClose={() => { preview.stop(); setLongEditRequest(0) }}
        onSearchChange={preview.stop}
        onChange={next => commit(next.slice('voice:'.length))}
        renderSearchAction={canType && searchable ? close => (
          <>
            <WorkbenchIconButton size="sm" data-voice-custom-open className="shrink-0"
              icon={<IconPlus />} label={t('generationCommon.parameters.ownVoiceId')} aria-expanded={longEditing}
              onClick={() => setLongEditRequest(request => request + 1)} />
            {canClear && <ClearVoice voice={label} onClear={() => { commit(''); close() }} />}
          </>
        ) : undefined}
        renderFooter={showEditor || preview.failed ? close => (
          <div className="min-w-0" data-voice-footer={control.key}>
            {preview.failed && <div role="status" className="px-2 py-1 text-micro text-nomi-ink-60">
              {t('generationCommon.parameters.voiceSampleFailed')}
            </div>}
            {showEditor && <CustomVoice control={control} initial={custom ? value : ''} focusRequest={longEditRequest}
              canClear={canClear && custom && !searchable} onCommit={commit} close={close} />}
          </div>
        ) : undefined}
      />
      {notice && <ParameterHelpMark name={t('generationCommon.parameters.sentPreview')} text={notice.text} />}
    </span>
  )
}
