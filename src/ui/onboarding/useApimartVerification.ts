import React from 'react'
import { useTranslation } from 'react-i18next'
import { showInfoToast } from '../../utils/showInfoToast'
import { isApimartKeyCandidate, type VendorBalanceCheck, type VendorBalanceFailure, type VendorReportedBalance } from '../../../electron/shared/contracts/vendorAccountBalance'
import { getDesktopBridge } from '../../desktop/bridge'
import { APIMART_CONNECTED_EVENT, persistApimartOpenedAt } from './apimartConnectRoute'
import { trackOnboardingStep } from '../../workbench/onboarding/onboardingState'
import { generationIdentity } from '../../../electron/shared/observability/errorTaxonomy'

type LocalStage = 'idle' | 'checking' | 'format' | 'keychain' | 'topup' | 'keyQuota' | 'passed'
type Stage = LocalStage | VendorBalanceFailure

export function normalizeApimartKeyInput(raw?: string): string | undefined {
  return raw?.trim().replace(/^Bearer\s+/i, '').trim()
}

export function isExhaustedBalance(snapshot?: VendorReportedBalance | null): boolean {
  return snapshot?.remainCredits === 0 && !snapshot.unlimited
}

function receivedStage(result: Extract<VendorBalanceCheck, {status: 'received'}>) {
  if (isExhaustedBalance(result.accountBalance)) return 'topup'
  if (isExhaustedBalance(result.keyQuota)) return 'keyQuota'
  return 'passed'
}

export function useApimartVerification(onSaved: () => void) {
  const { t } = useTranslation()
  const [stage, setStage] = React.useState<Stage>('idle')
  const [suffix, setSuffix] = React.useState('')
  const [received, setReceived] = React.useState<Extract<VendorBalanceCheck, {status: 'received'}> | null>(null)
  const candidate = React.useRef('')
  const exhaustedQuotas = React.useRef(new Map<string, VendorReportedBalance>())
  const verifySucceededReported = React.useRef(false)
  const inFlight = React.useRef(false)
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; candidate.current = '' }
  }, [])

  const check = React.useCallback(async (raw?: string) => {
    if (inFlight.current) return
    const key = normalizeApimartKeyInput(raw)
    const isDirectSubmission = raw !== undefined
    if (isDirectSubmission && (!key || !isApimartKeyCandidate(key))) {
      candidate.current = ''
      verifySucceededReported.current = false
      setSuffix('')
      setStage('format')
      trackOnboardingStep({ step: 'key_submitted', providerClass: 'builtin' })
      trackOnboardingStep({ step: 'verify_failed', providerClass: 'builtin', problem: generationIdentity('input') })
      return
    }
    const catalog = getDesktopBridge()?.modelCatalog
    if (!catalog) { setStage('unavailable'); return }
    if (key) {
      candidate.current = key
      verifySucceededReported.current = false
      setSuffix(key.slice(-4))
      trackOnboardingStep({ step: 'key_submitted', providerClass: 'builtin' })
    }
    setReceived(null)
    setStage('checking')
    inFlight.current = true
    try {
      const result = key
        ? await catalog.upsertVendorApiKey('apimart', { apiKey: key, enabled: false, source: 'apimart-connect' }) as VendorBalanceCheck
        : await catalog.recheckApimartBalance?.()
      candidate.current = ''
      if (result?.status === 'received') persistApimartOpenedAt(0)
      if (!mounted.current) return
      if (result?.status === 'received') {
        const { checkedKeyId, keyQuota: quota } = result
        if (quota && isExhaustedBalance(quota)) exhaustedQuotas.current.set(checkedKeyId, quota)
        else if (quota?.unlimited || (quota?.remainCredits ?? 0) > 0) exhaustedQuotas.current.delete(checkedKeyId)
        const verified = { ...result, keyQuota: exhaustedQuotas.current.get(checkedKeyId) ?? quota }
        const settled = receivedStage(verified)
        setReceived(verified)
        setStage(settled)
        if (settled === 'passed') {
          if (!verifySucceededReported.current) {
            verifySucceededReported.current = true
            trackOnboardingStep({ step: 'verify_succeeded', providerClass: 'builtin' })
          }
        } else if (key) {
          trackOnboardingStep({ step: 'verify_failed', providerClass: 'builtin', problem: generationIdentity('balance') })
        }
      } else {
        const failedStage = result?.status ?? 'unavailable'
        setStage(failedStage)
        if (key) {
          const problem = failedStage === 'invalid' ? generationIdentity('auth') : failedStage === 'offline' ? generationIdentity('network') : generationIdentity('unknown')
          trackOnboardingStep({ step: 'verify_failed', providerClass: 'builtin', problem })
        }
      }
    } catch (error) {
      if (!mounted.current) return
      if (/system (keychain|secure storage)|could not be encrypted/i.test(String(error))) {
        setStage('keychain')
        if (key) trackOnboardingStep({ step: 'verify_failed', providerClass: 'builtin', problem: generationIdentity('unknown') })
      } else {
        candidate.current = ''
        const isInvalid = String(error).includes('apimart-key-invalid')
        setStage(isInvalid ? 'invalid' : 'unavailable')
        if (key) trackOnboardingStep({ step: 'verify_failed', providerClass: 'builtin', problem: generationIdentity(isInvalid ? 'auth' : 'unknown') })
      }
    } finally {
      inFlight.current = false
    }
  }, [])
  React.useEffect(() => {
    const retry = () => { void check() }
    if (stage === 'offline') {
      window.addEventListener('online', retry)
      return () => window.removeEventListener('online', retry)
    }
    if (stage === 'topup' || stage === 'keyQuota') {
      const onVisible = () => { if (document.visibilityState === 'visible') retry() }
      window.addEventListener('focus', retry)
      document.addEventListener('visibilitychange', onVisible)
      return () => {
        window.removeEventListener('focus', retry)
        document.removeEventListener('visibilitychange', onVisible)
      }
    }
  }, [check, stage])
  React.useEffect(() => {
    if (stage !== 'passed' || !received) return
    const timer = window.setTimeout(() => {
      const { accountBalance, keyQuota } = received
      const balanceUnavailable = accountBalance === null && keyQuota === null
      window.dispatchEvent(new CustomEvent(APIMART_CONNECTED_EVENT, { detail: {
        remainCredits: accountBalance?.remainCredits ?? null,
        unlimited: accountBalance?.unlimited ?? null,
        balanceUnavailable,
      } }))
      onSaved()
      if (balanceUnavailable) showInfoToast(t('modelSetup.apimartVerification.savedBalanceUnavailable'))
    }, 450)
    return () => window.clearTimeout(timer)
  }, [stage, received, onSaved, t])
  return { stage, suffix, received, check, retry: () => check(stage === 'keychain' ? candidate.current : undefined),
    reset: () => { setStage('idle'); setSuffix(''); candidate.current = ''; verifySucceededReported.current = false } }
}
