// 软件里的更新：查 → 下 → 重启装上，和界面上三个按钮走同一组口子（window.nomiDesktop.update）。
// 只给 windows-installer-scenarios.mjs 的 A17–A19 用；弹窗怎么点，见 user-steps.mjs。
import { clearTimeout, setTimeout } from 'node:timers'
import { URL } from 'node:url'

const OWN_HOST = 'nomiaqm.com'
const GITHUB_HOST = 'github.com'
/** 起软件时带上它：只让我们的域名解析不出来，别的照常。 */
export const CUT_OWN_DOMAIN = `--host-resolver-rules=MAP ${OWN_HOST} ~NOTFOUND`

/**
 * 按更新器自己的联网记录，说安装包是从哪边拿到的；和该走的那边对不上就是 problem。
 * 我们的域名好好的（up）：必须从它拿到。唯一的例外是 Cloudflare 把这台机器当机器人拦了：软件自己换 GitHub 下完，
 * 该做的都做到了，只记一句 note。包是它给的、但它把别的问话转去了 GitHub，也记一句：连不上 GitHub 的人那时查不到更新。
 * 断了（cut）：先问过它、没连上，再从 GitHub 拿到。
 */
export function installerRoute(requests, { installerName, ownDomain }) {
  const to = (host) => requests.filter((request) => new URL(request.url).hostname === host)
  const forInstaller = (list) => list.filter((request) => new URL(request.url).pathname.endsWith(`/${installerName}`))
  const own = to(OWN_HOST)
  const from = forInstaller(to(GITHUB_HOST)).length > 0 ? GITHUB_HOST
    : forInstaller(own).some((request) => request.answer === 200) ? OWN_HOST : null
  const heard = own.map((request) => `${request.answer} ${new URL(request.url).pathname}`).join(', ')
  if (own.length === 0) return { from, problem: `${OWN_HOST} was never asked` }
  if (ownDomain === 'cut') {
    if (own.some((request) => typeof request.answer === 'number')) return { from, problem: `${OWN_HOST} still answered after it was cut off: ${heard}` }
    return from === GITHUB_HOST ? { from } : { from, problem: `the installer did not come from ${GITHUB_HOST} after ${OWN_HOST} was cut off` }
  }
  if (from === OWN_HOST) return own.some((request) => request.answer >= 300) ? { from, note: `${OWN_HOST} did not answer everything itself: ${heard}` } : { from }
  if (from === GITHUB_HOST && own.some((request) => request.challenged)) return { from, note: `Cloudflare challenged this machine, so the app switched to ${GITHUB_HOST}: ${heard}` }
  return { from, problem: `the installer did not come from ${OWN_HOST}: ${heard}` }
}

const within = (ms, work, what) => {
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not finish in ${ms / 1000}s`)), ms) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** 从现在起记下更新器发的每个请求；返回的函数随时交出已经记下的。 */
export async function recordRequests(app) {
  await app.evaluate(({ session }) => {
    const requests = globalThis.__nomiUpdateRequests = []
    const note = (details, answer) => {
      const { origin, pathname } = new URL(details.url) // 去掉问号后面：GitHub 的下载地址里带着临时签名
      // 跳转由更新器自己跟：原来那次随后被它掐掉，已经记过跳转，不再当成一次失败。
      if (answer === 'net::ERR_ABORTED' && requests.some((request) => request.url === origin + pathname && request.answer >= 300)) return
      const challenged = Object.keys(details.responseHeaders ?? {}).some((name) => name.toLowerCase() === 'cf-mitigated')
      requests.push({ url: origin + pathname, answer, ...(challenged ? { challenged } : {}) })
    }
    // 和 electron-updater 用的是同一个会话（electronHttpExecutor.js 的 NET_SESSION_NAME 与选项）。
    const { webRequest } = session.fromPartition('electron-updater', { cache: false })
    webRequest.onCompleted((details) => note(details, details.statusCode))
    webRequest.onBeforeRedirect((details) => note(details, details.statusCode))
    webRequest.onErrorOccurred((details) => note(details, details.error))
  })
  return () => app.evaluate(() => globalThis.__nomiUpdateRequests)
}

/** 查到 version 并下完；回来时软件还开着。 */
export async function downloadUpdate(win, version) {
  const { offered, done } = await within(15 * 60_000, win.evaluate(async () => {
    const { update } = globalThis.nomiDesktop
    const now = async () => (await update.snapshot()).state
    await update.setEarlyAccess(true) // 最新一版可能还在分批放量，不开就看运气
    await update.check()
    const offered = await now()
    if (offered.phase === 'available') await update.download()
    return { offered, done: await now() }
  }), 'downloading the update inside the app')
  if (offered.phase !== 'available' || offered.latestVersion !== version) throw new Error(`the app was not offered ${version}: ${JSON.stringify(offered)}`)
  if (done.phase !== 'downloaded') throw new Error(`the app did not finish downloading ${version}: ${JSON.stringify(done)}`)
}

/** 点「重启以更新」。软件随即退出，这句问话断在半路是正常的；没退就把它的理由抛出来。 */
export async function restartToUpdate(win) {
  const answer = await within(60_000, win.evaluate(() => globalThis.nomiDesktop.update.install()).catch(() => ({ ok: true })), 'restarting to update')
  if (!answer.ok) throw new Error(`the app refused to restart into the update: ${JSON.stringify(answer)}`)
}
