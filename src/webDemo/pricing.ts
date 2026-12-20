import type { DesktopOnboardingBridge } from '../desktop/onboardingBridgeTypes'

type Request = Parameters<DesktopOnboardingBridge['vendorPricePreview']>[0]
type Rate = { id: string; rate: number; label: Record<'zh-CN' | 'en', string> }
export type PublicPrices = { checked: string; videos: Rate[]; images: Rate[] }

function units(value: unknown) {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null
}

// Match only the exact APIMart variants in the sample catalog. Token pricing is not a per-image price.
export function estimate(prices: PublicPrices, input: Request | null) {
  if (input?.vendorKey !== 'apimart') return null
  const params = input.request.extras ?? {}
  const count = units(params.n ?? params.count ?? 1)
  if (!count) return null
  const resolution = String(params.resolution ?? '').toLowerCase()
  let id: string
  let seconds: number | null = null
  switch (params.modelKey) {
    case 'kling-v3': {
      const size = params.mode === 'std' ? '720p' : params.mode === 'pro' ? '1080p' : null
      if (!size || (resolution && resolution !== size)) return null
      if (params.audio !== undefined && typeof params.audio !== 'boolean') return null
      id = 'kling-3-' + size + (params.audio ? '-audio' : '')
      seconds = units(params.duration)
      if (!seconds) return null
      break
    }
    case 'doubao-seedance-2.5':
      if (resolution !== '720p' || params.draft_task_id) return null
      id = 'seedance-2-5-720p'
      seconds = units(params.duration)
      if (!seconds) return null
      break
    case 'gemini-3-pro-image-preview':
      if (!['1k', '2k', '4k'].includes(resolution)) return null
      id = resolution === '4k' ? 'nano-banana-pro-4k' : 'nano-banana-pro-2k'
      break
    default: return null
  }
  const row = (seconds ? prices.videos : prices.images).find(entry => entry.id === id)
  if (!row || !Number.isFinite(row.rate) || row.rate <= 0) return null
  const usd = Number((row.rate * count * (seconds ?? 1)).toFixed(6))
  if (!Number.isFinite(usd) || usd <= 0) return null
  const quote = {
    kind: 'estimate', unit: 'usd', usd, origin: 'snapshot', asOf: prices.checked,
    source: 'apimart', vendorName: 'APIMart',
  } as const
  return { quote, label: row.label, seconds, count }
}
