import { desktopT } from '../desktopStrings'
import type { GenerationProviderCapabilityProfile } from './generationProviderCapabilities'

export type GenerationRecoveryState =
  | 'submission_unknown'
  | 'cancel_requested'
  | 'cancelled'

export type GenerationRecoveryLocale = 'zh-CN' | 'en'

export type GenerationRecoveryProjection = Readonly<{
  state: GenerationRecoveryState
  profile: GenerationProviderCapabilityProfile
  title: string
  message: string
  nextAction: 'reconcile' | 'manual_review' | 'observe' | 'create_new_attempt'
  allowAutomaticRetry: false
  allowNewAttempt: boolean
  status?: 'detached'
  providerReference?: string
}>

/**
 * Translate provider limitations into one honest, actionable user-facing state.
 * This is deliberately pure: it never decides to call a provider or retry.
 */
export function projectGenerationRecovery(input: {
  state: GenerationRecoveryState
  profile: GenerationProviderCapabilityProfile
  providerReference?: string
  locale?: GenerationRecoveryLocale
}): GenerationRecoveryProjection {
  const providerReference = input.providerReference?.trim() || undefined
  const locale = input.locale ?? 'zh-CN'
  if (input.state === 'submission_unknown') {
    if (input.profile === 'full_recovery') {
      return {
        state: input.state,
        profile: input.profile,
        title: desktopT('recovery.checking', {}, locale),
        message: providerReference ? desktopT('recovery.checkingTaskById', { providerReference }, locale) : desktopT('recovery.checkingTask', {}, locale),
        nextAction: 'reconcile',
        allowAutomaticRetry: false,
        allowNewAttempt: false,
        ...(providerReference ? { providerReference } : {}),
      }
    }
    if (input.profile === 'observe_only') {
      return {
        state: input.state,
        profile: input.profile,
        title: providerReference ? desktopT('recovery.uncertain', {}, locale) : desktopT('recovery.needsCheck', {}, locale),
        message: providerReference ? desktopT('recovery.acceptedById', { providerReference }, locale) : desktopT('recovery.accepted', {}, locale),
        nextAction: providerReference ? 'reconcile' : 'manual_review',
        allowAutomaticRetry: false,
        allowNewAttempt: true,
        ...(providerReference ? { providerReference } : {}),
      }
    }
    return {
      state: input.state,
      profile: input.profile,
      title: desktopT('recovery.needsCheck', {}, locale),
      message: desktopT('recovery.verify', {}, locale),
      nextAction: 'manual_review',
      allowAutomaticRetry: false,
      allowNewAttempt: true,
    }
  }

  if (input.state === 'cancel_requested') {
    const remoteMayContinue = input.profile !== 'full_recovery'
    return {
      state: input.state,
      profile: input.profile,
      title: remoteMayContinue ? desktopT('recovery.waitingStopped', {}, locale) : desktopT('recovery.cancelling', {}, locale),
      message: remoteMayContinue
        ? desktopT('recovery.mayContinue', {}, locale)
        : desktopT('recovery.checkingCancellation', {}, locale),
      nextAction: 'observe',
      allowAutomaticRetry: false,
      allowNewAttempt: false,
      ...(remoteMayContinue ? { status: 'detached' as const } : {}),
      ...(providerReference ? { providerReference } : {}),
    }
  }

  return {
    state: input.state,
    profile: input.profile,
    title: desktopT('recovery.stopped', {}, locale),
    message: desktopT('recovery.stoppedDetail', {}, locale),
    nextAction: 'create_new_attempt',
    allowAutomaticRetry: false,
    allowNewAttempt: true,
    ...(providerReference ? { providerReference } : {}),
  }
}
