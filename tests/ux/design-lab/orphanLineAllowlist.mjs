// 短末行白名单的读法与键（唯一 owner）。条目必须带理由，且只减不增。
import fs from 'node:fs'

export const orphanKey = (hit) => `${hit.screen}/${hit.state}/${hit.locale}/${hit.size}/${hit.tag}.${hit.className}`

export function loadOrphanAllowlist() {
  const { entries } = JSON.parse(fs.readFileSync(new URL('./orphanLineAllowlist.json', import.meta.url), 'utf8'))
  for (const [key, why] of Object.entries(entries)) {
    if (typeof why !== 'string' || why.trim().length < 12) throw new Error(`短末行白名单条目缺理由：${key}`)
  }
  return new Set(Object.keys(entries))
}

export { isListedOnly } from '../../../scripts/lib/orphanLineProbe.mjs'
