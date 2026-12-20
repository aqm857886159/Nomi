export function normalizeVideoResolution(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\s+/g, '').toLowerCase()
}
