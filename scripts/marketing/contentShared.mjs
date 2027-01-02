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
  businessUrl: 'https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml',
  discussionUrl: 'https://github.com/aqm857886159/Nomi/discussions',
  issuesUrl: 'https://github.com/aqm857886159/Nomi/issues',
  bilibiliUrl: 'https://www.bilibili.com/video/BV1Lf8b6nEjf/',
  twitterUrl: 'https://x.com/sdf297417627618',
  licenseName: 'AGPL-3.0-only',
  licenseUrl: 'https://www.gnu.org/licenses/agpl-3.0.html',
  wechatId: 'TZ857886159',
  // 换群码只做两件事：把用户发来的微信截图跑 scripts/marketing/crop-community-qr.mjs 裁成 group-qr.png，再改这个日期。
  groupQr: Object.freeze({ src: '/assets/community/group-qr.png', expires: '2027-01-08' }),
  authorQr: '/assets/community/maintainer-qr.png',
  quickstartUrl: '/quickstart',
  mcpGuideUrl: 'https://github.com/aqm857886159/Nomi/blob/main/docs/guide/capability-core-cli-mcp.md',
  // 首屏宣传片位：视频托管在 R2（nomi-site-clips，走 /clips/*，登记在 marketing/content/site-films.json），
  // 登记存在才出看片入口 / 循环底片，没登记时只放海报，页面不缺东西、不报 404。
  promoFilm: { 'zh-CN': siteFilmSrc('first-cut-zh'), en: siteFilmSrc('nomi-promo-en'), ja: siteFilmSrc('nomi-promo-en') },
  promoLoop: { 'zh-CN': siteFilmSrc('first-cut-loop-zh'), en: siteFilmSrc('nomi-promo-loop-3-en'), ja: siteFilmSrc('nomi-promo-loop-3-en') },
})


/**
 * 首页的画面，全部来自我们自己的片子和真组件（中英各一张，日文用英文版）。尺寸写死防跳版。
 * hero = 宣传片循环的第 1 帧（循环盖上去时不跳）；live-demo = 在线演示自己的截图；step-* = 每一步只放大一处。
 * 截图时四边和里面的卡片都不许切到半行字，也要和旁边那句话讲的是同一件事：换图后 zh、en 各按原尺寸看一遍。
 */
const HOME_SHOT_SIZES = Object.freeze({
  hero: { width: 1920, height: 1080 },
  'live-demo': { width: 1742, height: 980 },
  'step-script': { width: 1120, height: 549 },
  'step-reference': { width: 830, height: 324 },
  'step-layer': { width: 1840, height: 1208 },
  'step-sound': { width: 2000, height: 990 },
  'step-formats': { width: 1156, height: 584 },
  // 首页、上手页、功能页：前两张取自 RELAY 36 秒、37 秒。
  'step-ask': { width: 1120, height: 456 },
  'agent-reply': { width: 1120, height: 519 },
  'agent-permission': { width: 920, height: 920 },
  'agent-connect': { width: 1280, height: 1024 },
  // Nomi 0.26.0 正式版深色界面。接入页英文说明换行较多，保留各自的真实高度。
  'step-connect': { width: 1136, height: 888, enHeight: 1016 },
  'step-export': { width: 1920, height: 1080 },
  'canvas-refs': { width: 2560, height: 1600 },
  'send-price': { width: 1225, height: 493 },
})
export const homeShot = (name, locale) => {
  const size = HOME_SHOT_SIZES[name]
  if (!size) throw new Error(`Unknown homepage shot: ${name}`)
  const zh = locale === 'zh-CN'
  return { src: `/assets/home/${name}-${zh ? 'zh' : 'en'}.webp`, width: size.width, height: zh ? size.height : size.enHeight ?? size.height }
}

/** 没有字的成片画面，三种语言共用。 */
const HOME_STILL_SIZES = Object.freeze({
  'film-ember': { width: 2112, height: 1188 },
  'film-apex': { width: 1060, height: 596 },
  'film-roast': { width: 1060, height: 596 },
  'nomi-window': { width: 1120, height: 886 },
})
export const homeStill = (name) => {
  const size = HOME_STILL_SIZES[name]
  if (!size) throw new Error(`Unknown homepage still: ${name}`)
  return { src: `/assets/home/${name}.webp`, ...size }
}

/** 首页那批图的全部文件名和尺寸：测试拿它和文件夹对，缺一张、多一张、尺寸写错都红。 */
export const homeImages = () => [
  ...Object.keys(HOME_SHOT_SIZES).flatMap((name) => ['zh-CN', 'en'].map((locale) => homeShot(name, locale))),
  ...Object.keys(HOME_STILL_SIZES).map(homeStill),
]
