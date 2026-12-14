import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { notify } from '../../ui/notificationPolicy'
import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'

/**
 * 设置里「自动化权限」开关的写入口：先改界面，再写主进程。
 * 写失败（主进程拒绝）就把**这次改的键**还原到写之前的值，并交出一句原地说明（§4.5：原地优先）——
 * 不再显示成「已存」。成功后清掉旧的失败说明。没有桌面桥（网页预览）只改界面。
 */
export function useAutomationPolicyWrite(
  policy: AutomationPolicySettings,
  setPolicy: (next: AutomationPolicySettings) => void,
  loaded: boolean,
): { update: (patch: Partial<AutomationPolicySettings>) => void; error: string | null } {
  const { t } = useTranslation()
  const [error, setError] = React.useState<string | null>(null)
  // 连点两个开关时，第二次要基于第一次的结果；渲染还没来得及更新 policy，所以另留一份同步的最新值。
  const latest = React.useRef(policy)
  latest.current = policy
  const update = React.useCallback((patch: Partial<AutomationPolicySettings>): void => {
    if (!loaded) return
    const before = latest.current as unknown as Record<string, unknown>
    const next = { ...latest.current, ...patch }
    latest.current = next
    setPolicy(next)
    const set = getDesktopBridge()?.settings?.automationPolicy?.set
    if (!set) return
    void set(next)
      .then((stored) => {
        setError(null)
        if (stored) {
          latest.current = stored
          setPolicy(stored)
          window.dispatchEvent(new CustomEvent('nomi-automation-policy-changed'))
        }
      })
      .catch(() => {
        const restored = { ...latest.current } as Record<string, unknown>
        for (const key of Object.keys(patch)) restored[key] = before[key]
        latest.current = restored as AutomationPolicySettings
        setPolicy(latest.current)
        notify({ identity: 'settings:automation-policy', reason: 'write-failed', message: t('settings.ai.policyWriteFailed'), type: 'error', level: 'inline', present: setError })
      })
  }, [loaded, setPolicy, t])
  return { update, error }
}
