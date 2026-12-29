import siteData from '../../marketing/data/site-data.json' with { type: 'json' }
import { readSiteRelease } from '../site/released-version.mjs'
import { agentPermissions } from './agent-permissions.mjs'
import { siteFilmSrc } from './site-films-manifest.mjs'

// https://www.electronjs.org/docs/latest/breaking-changes — 38 起要求 12，44 起要求 13。
// 越过已核对的主版本时先查支持范围，不能继续向下载者承诺旧系统。
export function macFloorForElectron(version) {
  const major = Number(/^(\d+)\.\d+\.\d+$/.exec(version)?.[1])
  if (!(major >= 38 && major <= 46)) throw new Error(`Review macOS support for Electron ${version}`)
  return major >= 44 ? 13 : 12
}

const { releasedVersion, releasedElectronVersion } = readSiteRelease(siteData)
export const macFloor = macFloorForElectron(releasedElectronVersion)

const { 'zh-CN': zhPermissions, en: enPermissions } = agentPermissions
export const zhPermissionSummary = `${zhPermissions.defaultLabel}：${zhPermissions.requestWhy}${zhPermissions.direct}：${zhPermissions.directWhy}`
export const enPermissionSummary = `${enPermissions.defaultLabel} — ${enPermissions.requestWhy} ${enPermissions.direct} — ${enPermissions.directWhy}`

export const shared = Object.freeze({
  version: releasedVersion,
  siteUrl: 'https://nomiaqm.com',
  repositoryUrl: 'https://github.com/aqm857886159/Nomi',
  atomgitUrl: 'https://atomgit.com/aqm857886159/Nomi',
  releaseUrl: 'https://github.com/aqm857886159/Nomi/releases/latest',
  businessUrl: 'https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml',
  discussionUrl: 'https://github.com/aqm857886159/Nomi/discussions',
  issuesUrl: 'https://github.com/aqm857886159/Nomi/issues',
  bilibiliUrl: 'https://www.bilibili.com/video/BV1Lf8b6nEjf/',
  twitterUrl: 'https://x.com/sdf297417627618',
  licenseName: 'AGPL-3.0-only',
  licenseUrl: 'https://www.gnu.org/licenses/agpl-3.0.html',
  wechatId: 'TZ857886159',
  // 换群码只做两件事：把用户发来的微信截图跑 scripts/marketing/crop-community-qr.mjs 裁成 group-qr.png，再改这个日期。
  groupQr: Object.freeze({ src: '/assets/community/group-qr.png', expires: '2026-12-27' }),
  authorQr: '/assets/community/maintainer-qr.png',
  quickstartUrl: '/quickstart',
  mcpGuideUrl: 'https://github.com/aqm857886159/Nomi/blob/main/docs/guide/capability-core-cli-mcp.md',
  // 首屏宣传片位：视频托管在 R2（nomi-site-clips，走 /clips/*，登记在 marketing/content/site-films.json），
  // 登记存在才出看片入口 / 循环底片，没登记时只放海报，页面不缺东西、不报 404。
  promoFilm: { 'zh-CN': siteFilmSrc('nomi-promo-zh'), en: siteFilmSrc('nomi-promo-en'), ja: siteFilmSrc('nomi-promo-en') },
  promoLoop: { 'zh-CN': siteFilmSrc('nomi-promo-loop'), en: siteFilmSrc('nomi-promo-loop-en'), ja: siteFilmSrc('nomi-promo-loop-en') },
})

export const promoStill = (id) => `/assets/promo-0.22/still-${id}.webp`

/** 首页用到的真实界面截图（out-ui2 裁出的 WebP，见 docs/plan/2026-12-07-site-style-a.md）。中英各一张，尺寸写死防跳版。 */
const HOME_SHOT_SIZES = Object.freeze({
  poster: { width: 1600, height: 900 },
  apimart: { width: 1145, height: 125 },
  custom: { width: 1165, height: 545 },
  canvas: { width: 2400, height: 1008 },
})
export const homeShot = (name, locale) => {
  const size = HOME_SHOT_SIZES[name]
  if (!size) throw new Error(`Unknown homepage shot: ${name}`)
  return { src: `/assets/home-2026-12-07/${name}-${locale === 'zh-CN' ? 'zh' : 'en'}.webp`, ...size }
}
