// 下载地址唯一的家。这里有两样东西，各有各的名字，别混用：
// - downloadUrls：给人点的，走我们自己的域名（worker/downloadRedirect.ts）。
// - releaseFileUrl / latestFileUrl：GitHub 发布页上的原文件，只给抄文件和退回用。退回要是指回自己的域名，就会原地打转。
export const SITE = 'https://nomiaqm.com'
const SITE_DOWNLOAD = `${SITE}/download`

/** 我们的发布页在 github.com 上的路径。更新用的那条路在我们自己的域名上也叫这个名字（worker/releaseFeed.ts）。 */
export const RELEASES_PATH = '/aqm857886159/Nomi/releases'
export const GITHUB_RELEASES = `https://github.com${RELEASES_PATH}`
/** electron-updater 对 github.com 以外的域名用这个地址问「最新是哪一版」。 */
export const LATEST_API_PATH = `/api/v3/repos${RELEASES_PATH}/latest`

/** 三个安装包：网址里的名字，和发布页上的文件名（存到电脑里、写在页面上的也是它）。 */
export const installers = Object.freeze({
  windowsX64: Object.freeze({ target: 'windows-x64', file: 'Nomi-windows-setup.exe' }),
  macArm64: Object.freeze({ target: 'mac-arm64', file: 'Nomi-mac-arm64.dmg' }),
  macX64: Object.freeze({ target: 'mac-x64', file: 'Nomi-mac-intel.dmg' }),
})

export const downloadUrls = Object.freeze({
  windowsX64: `${SITE_DOWNLOAD}/${installers.windowsX64.target}`,
  macArm64: `${SITE_DOWNLOAD}/${installers.macArm64.target}`,
  macX64: `${SITE_DOWNLOAD}/${installers.macX64.target}`,
})

/** 发布页上某一版的原文件。 @param {string} tag @param {string} file */
export const releaseFileUrl = (tag, file) => `${GITHUB_RELEASES}/download/${tag}/${file}`
/** 发布页上最新一版的原文件。 @param {string} file */
export const latestFileUrl = (file) => `${GITHUB_RELEASES}/latest/download/${file}`

export function selectDownload({ platform = '', userAgent = '', architecture = '' } = {}) {
  const platformText = `${platform} ${userAgent}`.toLowerCase()
  const architectureText = String(architecture).toLowerCase()

  if (/\b(?:win32|win64|windows)\b/.test(platformText) && !/arm/.test(architectureText)) return downloadUrls.windowsX64
  if (!/mac|darwin|iphone|ipad/.test(platformText)) return null
  if (/arm|aarch64/.test(architectureText) || /arm64/.test(platformText)) return downloadUrls.macArm64
  if (/x86|x64|intel/.test(architectureText)) return downloadUrls.macX64
  return null
}

/** 手机和平板装不了 Nomi（只有电脑版）。iPad 会自称 Mac，靠触点数认出来。 */
export function isHandheld({ platform = '', userAgent = '', touchPoints = 0 } = {}) {
  return /android|iphone|ipad|ipod|mobile/i.test(userAgent) || (/^mac/i.test(platform) && touchPoints > 1)
}

export function resolveDownloadRequest({ search = '', platform = '', userAgent = '', architecture = '', touchPoints = 0 } = {}) {
  const params = new URLSearchParams(search)
  const requestedPlatform = params.get('platform') || ''
  const requestedArchitecture = params.get('arch') || ''
  const hasExplicitTarget = params.has('platform') || params.has('arch')
  const handheld = isHandheld({ platform, userAgent, touchPoints })
  // 手机上一个安装包都不开下，链接里写明了型号也一样。
  const url = handheld ? null : hasExplicitTarget
    ? selectDownload({ platform: requestedPlatform, architecture: requestedArchitecture })
    : selectDownload({ platform, userAgent, architecture })

  return {
    handheld,
    autoDownload: params.get('download') === '1',
    hasExplicitTarget,
    url,
  }
}
