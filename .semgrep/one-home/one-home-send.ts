// one-home-send 规则测试夹具

declare function buildProfileHttpRequest(): unknown
declare function taskTemplateParams(): unknown
declare const sendNoMappingImageFallback: () => unknown

export function testSendRules(
  mode: { fixedParams?: Record<string, unknown> },
  declared: { fixedParams?: Record<string, unknown> },
  params: Record<string, unknown>,
  a: string,
  b: string,
  c: string,
  d: number,
) {
  // ruleid: one-home-own-vendor-request
  const v = buildProfileHttpRequest()
  // ruleid: one-home-expand-params-again
  const t = taskTemplateParams()
  // ruleid: one-home-fixed-params-again
  const f1 = Object.entries(mode.fixedParams ?? {})
  // ruleid: one-home-fixed-params-again
  const f2 = { ...declared.fixedParams }
  // ruleid: one-home-fixed-params-again
  const f3 = { ...params, ...mode.fixedParams }
  // ok: one-home-fixed-params-again
  const f4 = { ...params }
  // ruleid: one-home-reference-url-regex
  const REF_URL_RE = /^https?:/
  // ok: one-home-reference-url-regex
  const OTHER_RE = /^https?:/
  // ruleid: one-home-own-job-id
  const j1 = `generation:${a}:${b}:${c}:attempt-${d}`
  // ok: one-home-own-job-id
  const j2 = `other:${a}:${b}`
  // ruleid: one-home-no-mapping-fallback
  const fb = sendNoMappingImageFallback()

  return { v, t, f1, f2, f3, f4, REF_URL_RE, OTHER_RE, j1, j2, fb }
}
