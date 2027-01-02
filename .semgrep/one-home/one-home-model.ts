// one-home-model 规则测试夹具

declare function mediaKindForTaskKind(k: string): string
declare function getGenerationModelDefaults(): { image: unknown; video: unknown }
declare const DETERMINISTIC_POLICY: Record<string, unknown>

export function testModelRules(
  param: { key: string; durationSeconds?: number; duration?: number },
  vendorName: string,
  item: { vendor: string; label: string },
  defaults: Record<string, unknown>,
  kind: string,
) {
  // ruleid: one-home-aspect-key-list
  const keys = ['aspect_ratio', 'aspectRatio']
  // ruleid: one-home-aspect-key-list
  const isAspect = param.key === 'aspect_ratio'
  // ruleid: one-home-aspect-key-list
  const CUSTOM_SHAPE_KEYS = ['ratio']
  // ok: one-home-aspect-key-list
  const unrelated = ['prompt', 'seed']

  // ruleid: one-home-duration-key-list
  const isDur = param.key === 'duration' || param.key === 'durationSeconds'
  // ruleid: one-home-duration-key-list
  const sec = param.durationSeconds ?? param.duration
  // ok: one-home-duration-key-list
  const okDur = param.durationSeconds ?? 5

  // ruleid: one-home-model-line-label
  const text = `${item.label} · ${vendorName}`
  // ruleid: one-home-model-line-label
  const opt = { value: `${item.vendor}:m`, label: item.label }
  // ok: one-home-model-line-label
  const okOpt = { value: 'a', label: 'b' }

  // ruleid: one-home-own-default-model
  const d1 = defaults[kind]
  // ruleid: one-home-own-default-model
  const d2 = defaults[mediaKindForTaskKind(kind)]
  // ruleid: one-home-own-default-model
  const d3 = getGenerationModelDefaults().image
  // ok: one-home-own-default-model
  const d4 = defaults.other

  // ruleid: one-home-own-params-policy
  const p1 = { policy: { author: 'user' } }
  // ruleid: one-home-own-params-policy
  const p2 = { policy: { ...DETERMINISTIC_POLICY } }
  // ok: one-home-own-params-policy
  const p3 = { policy: resolvePolicy() }

  return { keys, isAspect, CUSTOM_SHAPE_KEYS, unrelated, isDur, sec, okDur, text, opt, okOpt, d1, d2, d3, d4, p1, p2, p3 }
}
declare function resolvePolicy(): unknown
