import fs from 'node:fs'
import path from 'node:path'

/**
 * R16 同类产品登记表与四层跨界校验（从 check-board-parity.mjs 拆出以控制单文件体积）。
 *   ① priorArt[0]（same-surface）锁定 docs/design/peers.json 的 peers；
 *   ② priorArt[1..n] 可选标 layer（mechanism / domain / interaction-ui）；
 *      命中 notPeers 时，仅 index > 0 且 layer ∈ {mechanism, interaction-ui} 且带非空 whatNotCopied 放行；
 *   ③ 任一项带 userApproved: { quote, date } 可由用户拍板放行。
 */
export const PEER_REGISTRY_REQUIRED_FROM = '2026-11-22'
export const PEER_REGISTRY_FILE = 'docs/design/peers.json'
export const PRIOR_ART_LAYERS = Object.freeze(['mechanism', 'domain', 'interaction-ui'])
export const CROSS_DOMAIN_ALLOWED_LAYERS = new Set(['mechanism', 'interaction-ui'])

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const boardDay = (date, manifest) => (
  /^(\d{4}-\d{2}-\d{2})(?:$|-)/.exec(String(date ?? ''))?.[1]
  ?? (ISO_DAY.test(String(manifest?.approvedOn ?? '')) ? manifest.approvedOn : null)
)
const lower = (value) => String(value ?? '').trim().toLowerCase()
const namesOf = (entry) => [entry?.product, ...(Array.isArray(entry?.aliases) ? entry.aliases : [])].map(lower).filter(Boolean)
const hasUserApproval = (item) => isNonEmptyString(item?.userApproved?.quote) && ISO_DAY.test(String(item?.userApproved?.date ?? ''))

export function loadPeerRegistry(root) {
  return JSON.parse(fs.readFileSync(path.join(root, PEER_REGISTRY_FILE), 'utf8'))
}

/** 登记表本身：用户拍过板（approval 有原话和日期），每家写清为什么算同类、对照哪几块、怎么看得到。 */
export function checkPeerRegistryFile(registry) {
  const tag = (msg) => `[${PEER_REGISTRY_FILE}] ${msg}`
  if (!registry || typeof registry !== 'object') return [tag('读不到或不是对象')]
  const errors = []
  if (!isNonEmptyString(registry.approval?.quote) || !ISO_DAY.test(String(registry.approval?.date ?? ''))) {
    errors.push(tag('approval 要写用户拍板的原话和日期 { quote, date }：同类是谁是产品判断，由用户定'))
  }
  const surfaces = new Set(Object.keys(registry.surfaces ?? {}))
  if (!Array.isArray(registry.peers) || registry.peers.length === 0) errors.push(tag('peers 不能为空'))
  for (const [index, peer] of (registry.peers ?? []).entries()) {
    for (const field of ['product', 'why', 'access']) if (!isNonEmptyString(peer?.[field])) errors.push(tag(`peers[${index}] 缺 ${field}`))
    if (!Array.isArray(peer?.surfaces) || peer.surfaces.length === 0) errors.push(tag(`peers[${index}] 缺 surfaces（按哪几块界面对照它）`))
    else for (const surface of peer.surfaces) if (!surfaces.has(surface)) errors.push(tag(`peers[${index}].surfaces 里的「${surface}」不在 surfaces 词表里`))
  }
  for (const [index, group] of (registry.notPeers ?? []).entries()) {
    if (!isNonEmptyString(group?.why)) errors.push(tag(`notPeers[${index}] 缺 why（为什么不算同类）`))
    if (!Array.isArray(group?.members) || group.members.length === 0) errors.push(tag(`notPeers[${index}] 缺 members`))
  }
  const peerNames = new Set((registry.peers ?? []).flatMap(namesOf))
  for (const member of (registry.notPeers ?? []).flatMap((group) => group?.members ?? [])) {
    for (const name of namesOf(member)) if (peerNames.has(name)) errors.push(tag(`「${name}」同时在 peers 和 notPeers 里`))
  }
  return errors
}

export function checkPeerRegistry({ board, manifest, date, registry }) {
  const day = boardDay(date, manifest)
  if (!day || day < PEER_REGISTRY_REQUIRED_FROM) return []
  const tag = (msg) => `[${board}] ${msg}`
  if (!registry || !Array.isArray(registry.peers)) return [tag(`读不到同类产品登记表 ${PEER_REGISTRY_FILE}`)]
  const items = Array.isArray(manifest?.priorArt) ? manifest.priorArt : []
  const errors = []
  const first = items[0]
  if (first?.kind === 'same-surface' && !hasUserApproval(first)) {
    const product = lower(first.product)
    if (!registry.peers.some((peer) => namesOf(peer).includes(product))) {
      errors.push(tag(`priorArt[0] 的「${first.product}」不在同类产品登记表（${PEER_REGISTRY_FILE} 的 peers）里：同类按 Nomi 的定位选，不按好不好打开选——先看登记表里同类的公开页面（官网、帮助中心、新手引导、更新日志）；要加一家先请用户拍板改登记表，或这一项带 userApproved: { quote: 用户原话, date }`))
    }
  }
  const banned = (registry.notPeers ?? []).flatMap((group) => (group?.members ?? []).map((member) => ({ product: member.product, group: group.product, names: namesOf(member) })))
  items.forEach((item, index) => {
    if (item?.layer !== undefined) {
      if (!PRIOR_ART_LAYERS.includes(item.layer)) {
        errors.push(tag(`priorArt[${index}].layer 非法（${item.layer}）：只认 ${PRIOR_ART_LAYERS.join(' / ')}`))
      } else if (index === 0) {
        errors.push(tag('priorArt[0]（same-surface）不能标 layer，锁定登记表 peers'))
      }
    }
    if (hasUserApproval(item)) return
    const text = lower([item?.product, item?.url, item?.takeaway].filter(Boolean).join(' '))
    const hit = banned.find((entry) => entry.names.some((name) => text.includes(name)))
    if (hit) {
      if (index > 0 && CROSS_DOMAIN_ALLOWED_LAYERS.has(item?.layer)) {
        if (!isNonEmptyString(item?.whatNotCopied)) {
          errors.push(tag(`priorArt[${index}] 跨界引用 ${hit.product}（layer=${item.layer}）缺 whatNotCopied：写清砍掉了它哪块开发者填 Key / 配 JSON 包袱，守住创作者定位`))
        }
        return
      }
      errors.push(tag(`priorArt[${index}] 用了 ${hit.product}，登记表里它「不算同类」（${hit.group}）：换成登记表里同类的做法；确实要借它，这一项带 userApproved: { quote: 用户原话, date }`))
    }
  })
  return errors
}
