// Migration at the queue read boundary. Missing historical dimensions stay absent.
import { generationIdentity, GENERATION_REASONS, isDomainWireCode, projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { isTelemetryEnvelope, type TelemetryEnvelope } from './telemetryEvents'

/** 0.24 onboarding ABI still used by the APIMart verification flow. */
export function upgradeOnboardingProps(value: Record<string, unknown>): Record<string, unknown> {
  const { failReason, ...base } = value
  if (base.step !== 'verify_failed' || !('failReason' in value) || 'class' in base || 'code' in base) return value
  switch (failReason) {
    case 'auth_failed': return { ...base, ...generationIdentity('auth') }
    case 'zero_quota': return { ...base, ...generationIdentity('balance') }
    case 'network': return { ...base, ...generationIdentity('network') }
    case 'invalid_format': return { ...base, ...generationIdentity('input') }
    case 'other': return { ...base, ...generationIdentity('unknown') }
    default: return value
  }
}

export function upgradeLegacyTelemetryEnvelope(raw: unknown): TelemetryEnvelope | null {
  if (!raw || typeof raw !== 'object' || !('props' in raw) || !('systemProps' in raw) || !('eventName' in raw)) return null
  const system = raw.systemProps
  if (!system || typeof system !== 'object' || !('appMajor' in system) || !('appMinor' in system)
    || system.appMajor !== 0 || typeof system.appMinor !== 'number' || system.appMinor > 24) return null
  if (!raw.props || typeof raw.props !== 'object' || Array.isArray(raw.props)) return null
  const props: Record<string, unknown> = { ...raw.props }
  switch (raw.eventName) {
    case 'app.started':
      props.lastExit ??= 'unknown'
      break
    case 'perf.session.summary':
      props.mainStallMax ??= 'unknown'
      props.mainStallCount ??= 'unknown'
      break
    case 'generation.completed': {
      if ('attemptCountBucket' in props) delete props.attemptCountBucket
      if (props.result === 'failure') {
        const local = typeof props.localRefusal === 'string' ? props.localRefusal : undefined
        const reason = GENERATION_REASONS.find(reason => reason === props.errorType) ?? 'unknown'
        Object.assign(props, isDomainWireCode('nomi', local) ? projectDomainProblem('nomi', local) : generationIdentity(reason))
        delete props.errorType
        delete props.localRefusal
      }
      break
    }
    case 'update.action':
      if (props.result === 'failure') {
        Object.assign(props, projectDomainProblem('update', props.reason === 'network' ? 'connection' : props.reason === 'parse' ? 'manifest' : 'unknown'))
        delete props.reason
      }
      break
    case 'onboarding.step':
      if (props.step === 'verify_failed') {
        const migrated = upgradeOnboardingProps(props)
        if ('failReason' in migrated) return null
        delete props.failReason
        Object.assign(props, migrated)
      }
      break
    case 'agent.turn.completed':
      if (props.result === 'failure') {
        Object.assign(props, generationIdentity(props.faultCategory === 'auth' ? 'auth' : props.faultCategory === 'quota' ? 'quota' : props.faultCategory === 'upstream' ? 'server' : 'unknown'))
        delete props.faultCategory
      }
      break
    case 'export.completed':
      if (props.result === 'failure') {
        Object.assign(props, projectDomainProblem('export', props.failureReason === 'ffmpeg_error' ? 'encoding' : props.failureReason === 'missing_media' ? 'media' : props.failureReason === 'disk_or_permission' ? 'filesystem' : 'unknown'))
        delete props.failureReason
      }
      break
    default: break
  }
  const next = { ...raw, props }
  return isTelemetryEnvelope(next) ? next : null
}
