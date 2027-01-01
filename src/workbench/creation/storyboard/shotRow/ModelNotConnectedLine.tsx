import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../../design'

/** 「这一镜用的是 X，现在没接」+「换一家」：点了只打开旁边的模型框，换成谁由他点。 */
export function ModelNotConnectedLine({ text, onSwitch }: { text: string; onSwitch?: (() => void) | undefined }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 items-center gap-2" data-storyboard-model-not-connected="true">
      <span className="min-w-0 text-micro text-workbench-danger">{text}</span>
      {onSwitch ? (
        <WorkbenchButton size="xs" onClick={onSwitch} className="shrink-0 font-normal" data-storyboard-switch-provider="true">
          {t('storyboardEditor.composerBar.switchProvider')}
        </WorkbenchButton>
      ) : null}
    </div>
  )
}

/** 打开这一条里的模型框（它自己管开合，这里只替他点那一下）。 */
export function openModelMenuIn(host: HTMLElement | null, slot: string): void {
  const trigger = host?.querySelector<HTMLButtonElement>(`${slot} button`)
  if (!trigger) return
  trigger.focus({ preventScroll: true })
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click()
}
