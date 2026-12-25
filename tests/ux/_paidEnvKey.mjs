// 付费走查的第二个凭据来源：环境变量里的 APIMart / Metaso key。
//
// 为什么存在：付费走查原来只有一条路——从用户**真实资料目录**拷凭据进隔离副本（_realProfile.mjs）。
// 有些会话（协调线、云端、没有真实资料的机器）按纪律不碰真实资料，却手里有一把专给验收用的 APIMart key。
// 这条路让它也能跑付费走查，而不绕过产品：
//   · 不读、不拷、不指纹真实资料目录（所以也不要求「用户的 Nomi 没开着」）；
//   · key 只经**可见的接入页**进被测 App（模型设置 → APIMart 只填 key 的页 → 保存；存下即可用，没有验证那一步），
//     与真人第一次接入走的是同一条界面路径；不直接改目录、不往 store 里灌（接入页的净化器就是为拦这种注入而写的）；
//   · 之后照现有护栏把花钱面收窄到被授权的模型（lockSpendToModels），跑完整个隔离副本删除。
//
// key 的卫生是这个模块的硬约束（tests/ux/_paidEnvKey.test.mjs 钉死）：
//   key 不进任何日志、报告、截图文件名、网络账本落盘、异常信息。Playwright 的 `fill(value)` 超时会把 value
//   原样写进错误的调用日志——所以进接入页那一段的异常一律先过 redact 再往外抛。
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { closeSettings, openModelSettings } from './_shell.mjs'

export const ENV_KEY_VAR = 'APIMART_API_KEY'
export const ENV_KEY_VENDOR = 'apimart'
export const METASO_ENV_KEY_VAR = 'METASO_API_KEY'
export const METASO_ENV_KEY_VENDOR = 'metaso'
export const REDACTED = '[REDACTED]'

/** 把环境变量读成 key（去首尾空白）；没设 / 全空白 = ''。 */
export function envKeyOf(env = process.env, variable = ENV_KEY_VAR) {
  return typeof env[variable] === 'string' ? env[variable].trim() : ''
}

/** 只要提供了一把环境变量凭据，就不再从真实资料补其他供应商的凭据。 */
export function paidCredentialSource(env = process.env) {
  return ENV_KEY_VENDORS.some(({ variable }) => envKeyOf(env, variable)) ? 'env-key' : 'real-profile'
}

/**
 * key 的形状检查。太短的串做「整串替换」会把正常文本一起抹掉，空白会让整串匹配失效；
 * 报错时**不回显** key 本身。
 */
export function assertUsableEnvKey(key, variable = ENV_KEY_VAR) {
  if (key.length < 8 || /\s/.test(key)) {
    throw new Error(`${variable} 的值形状不对（至少 8 位、不含空白）——不回显它，请重新核对环境变量`)
  }
  return key
}

const AUTH_HEADER = /(authorization["']?\s*[:=]\s*["']?)(?:bearer\s+|key\s+)?[^\s"',}]+/gi
const BEARER = /\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi
const KEY_PARAM = /([?&](?:api[_-]?key|key|token|access_token)=)[^&\s"']+/gi

/** 文本里抹掉：给定的 secret 原串、鉴权头、Bearer 串、URL 里的 key/token 参数。 */
export function redact(text, secrets = []) {
  let out = String(text ?? '')
  for (const secret of secrets) if (secret) out = out.split(secret).join(REDACTED)
  return out
    .replace(AUTH_HEADER, `$1${REDACTED}`)
    .replace(BEARER, `$1${REDACTED}`)
    .replace(KEY_PARAM, `$1${REDACTED}`)
}

/** 异常过 redact 再往外抛：message 与 stack 都抹，cause 不带出（它可能是未抹的原异常）。 */
export function redactedError(error, secrets = []) {
  const message = redact(error instanceof Error ? error.message : String(error), secrets)
  const safe = new Error(message)
  safe.stack = redact(error instanceof Error ? error.stack ?? message : message, secrets)
  return safe
}

/** 网络账本的一行 → 抹过的一行（账本本来不记请求头，这是防它哪天开始记）。 */
export function redactNetLogEntry(entry, secrets = []) {
  return JSON.parse(redact(JSON.stringify(entry), secrets))
}

/**
 * 目录里（递归）有哪些文件含 secret 原串；返回相对路径清单，**不回显内容**。
 * 按字节找（latin1），文本与二进制一视同仁——截图 PNG 里不会有明文 key，但报告 / 日志 / 账本会。
 */
export function filesContainingSecret(dir, secrets) {
  const needles = secrets.filter(Boolean).map((secret) => Buffer.from(secret, 'utf8'))
  if (needles.length === 0 || !fs.existsSync(dir)) return []
  const hits = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) { walk(file); continue }
      if (!entry.isFile()) continue
      const bytes = fs.readFileSync(file)
      if (needles.some((needle) => bytes.includes(needle))) hits.push(path.relative(dir, file))
      // 文件名也不许带 key（截图文件名、临时文件名）。
      else if (needles.some((needle) => entry.name.includes(needle.toString('utf8')))) hits.push(path.relative(dir, file))
    }
  }
  walk(dir)
  return hits
}

/** 跑完核一遍：证据目录里不能有 key；有就抛（只说哪些文件，不说内容）。 */
export function assertNoSecretOnDisk(dir, secrets) {
  const hits = filesContainingSecret(dir, secrets)
  if (hits.length) throw new Error(`key 泄漏进了证据目录（${hits.length} 个文件）：${redact(hits.join('、'), secrets)}——立即删掉这些文件并更换这把 key`)
}

// 首页的 APIMart 快捷入口只在没有账号时出现，混合接入必须先走它。名单和替身共用产品种子。
const { APIMART_VENDOR_SEED } = tsxRequire('../../electron/catalog/apimartVendor.ts', import.meta.url)
const { METASO_VENDOR_SEED } = tsxRequire('../../electron/catalog/metasoVendor.ts', import.meta.url)
const { AGNES_VENDOR_SEED } = tsxRequire('../../electron/catalog/agnesVendor.ts', import.meta.url)
export const ENV_KEY_VENDORS = Object.freeze([
  { seed: APIMART_VENDOR_SEED, variable: ENV_KEY_VAR, connect: connectApimartThroughVisibleUi },
  { seed: METASO_VENDOR_SEED, variable: METASO_ENV_KEY_VAR, connect: connectMetasoThroughVisibleUi },
])

// Agnes 只给本机替身演练，不注册环境变量，也不改变真付费的凭据来源。
export const NO_KEY_VENDORS = Object.freeze([
  ...ENV_KEY_VENDORS,
  { seed: AGNES_VENDOR_SEED, connect: (win, { apiKey, requiredModels }) => connectThroughVisibleUi(win, AGNES_VENDOR_SEED.key, apiKey, requiredModels) },
])

export const ENV_KEY_ALLOW_CATALOG = Object.freeze({
  vendors: ENV_KEY_VENDORS.map(({ seed }) => ({ key: seed.key, baseUrlHint: seed.baseUrl })),
  mappings: [],
})

/** APIMart 内置的文本模型 key（electron/catalog/apimartTexts.ts 的 APIMART_TEXT_MODELS；单测核对两者一致）。 */
const { APIMART_TEXT_MODELS } = tsxRequire('../../electron/catalog/apimartTexts.ts', import.meta.url)
export const APIMART_TEXT_MODEL_KEYS = Object.freeze(APIMART_TEXT_MODELS.filter((model) => model.meta?.promptRefineOnly !== true).map((model) => model.modelKey))

/** 界面一步的安全网（公共预算 owner：tests/ux/_station-budget.mjs）；只是上限，不是完成条件。 */
const STEP_MS = stationTimeout({ operations: 1 })

/**
 * 走可见的接入页把 APIMart key 装进被测 App，并确认被授权的模型和 Agent 的大脑都已可用。
 * 写法照 tests/ux/agent-vertical-spine-m0-m5.red.e2e.mjs 的 M3 段：点顶栏齿轮 → 设置里的「模型」页 → 点 APIMart →
 * 只填 key 的页（保存）→ 问主进程这些模型能不能用 → 关设置。
 * D-1117-delete-verification 之后没有「继续验证 → 认证」那一半：有请求格式的预置模型存下即可用。
 * 之后图片模型能不能用，由调用方的 lockSpendToModels 问主进程（不能用就在花钱前红）。
 *
 * 前提：无。项目库页和工作区里都行——入口是顶栏齿轮（`openModelSettings`，会等它出现），不是往 window 上派事件：
 * 事件是发了就走、不等有没有人听，页面刚（重）载、React 还没挂上监听时发出去就丢了，只剩 15 秒后一句「等不到模型设置页」
 * （2026-10-18 视频付费走查在项目库页接入时就是这么超时的，零花费）。
 *
 * 返回只含事实、不含 key 的小对象，给报告用。`stopAfterSave`：只做到「保存」为止（演练用）。
 */
export async function connectApimartThroughVisibleUi(win, { apiKey, textModelKey, requiredModels = [], stopAfterSave = false }) {
  const brain = textModelKey && !requiredModels.some(item => item.vendorKey === ENV_KEY_VENDOR && item.modelKey === textModelKey)
    ? [{ vendorKey: ENV_KEY_VENDOR, modelKey: textModelKey }] : []
  return connectThroughVisibleUi(win, ENV_KEY_VENDOR, apiKey, [...requiredModels, ...brain], stopAfterSave)
}

export async function connectMetasoThroughVisibleUi(win, { apiKey, requiredModels = [], stopAfterSave = false }) {
  return connectThroughVisibleUi(win, METASO_ENV_KEY_VENDOR, apiKey, requiredModels, stopAfterSave)
}

async function connectThroughVisibleUi(win, vendorKey, apiKey, want, stopAfterSave) {
  assertUsableEnvKey(apiKey, ENV_KEY_VENDORS.find(({ seed }) => seed.key === vendorKey)?.variable ?? vendorKey)
  const secrets = [apiKey]
  try {
    await openModelSettings(win, { label: '接入：打开模型设置', timeout: STEP_MS })
    const home = win.locator('[data-model-settings-page="home"]').first()
    await home.waitFor({ state: 'visible', timeout: STEP_MS })
    const keyPage = win.locator(`[data-key-only-vendor="${vendorKey}"]`).first()
    const connectPage = win.locator('[data-apimart-connect-page]').first()
    if (vendorKey !== ENV_KEY_VENDOR) {
      await home.locator('[data-model-home-action="other-ways"]').click({ timeout: STEP_MS })
      await win.locator('[data-model-home-action="more-builtin"]').click({ timeout: STEP_MS })
      await win.locator(`[data-builtin-platform="${vendorKey}"]`).click({ timeout: STEP_MS })
      await keyPage.waitFor({ state: 'visible', timeout: STEP_MS })
    } else {
      await home.locator(`[data-model-home-available="${ENV_KEY_VENDOR}"]`).first().click({ timeout: STEP_MS })
      await connectPage.or(keyPage).first().waitFor({ state: 'visible', timeout: STEP_MS })
    }
    if (vendorKey === ENV_KEY_VENDOR && await connectPage.isVisible()) {
      const keyInput = connectPage.locator('#apimart-connect-key-input').first()
      await keyInput.fill(apiKey)
      await keyInput.press('Enter')
      await connectPage.waitFor({ state: 'detached', timeout: STEP_MS })
    } else {
      const keyInput = keyPage.locator(`#key-only-${vendorKey}`).first()
      if (vendorKey !== ENV_KEY_VENDOR || !(await keyInput.isDisabled())) {
        await keyInput.fill(apiKey)
        await keyPage.getByRole('button', { name: /保存|Save/i }).first().click()
      }
      await keyPage.locator('[data-key-only-success]').waitFor({ state: 'visible', timeout: STEP_MS })
    }
    // 只演练「填 key → 保存」：key 已存住就停。
    if (stopAfterSave) return { vendorKey, keySaved: true, viaVisibleOnboarding: true }
    // D-1117-delete-verification：保存只存 key，有请求格式的预置模型存下即可用，没有「继续验证 → 认证」那一半可补。
    // 被授权的模型和大脑这一刻就该都能用；不能用就在花钱前红（一分钱没花）。问被测 App 自己那份可用性投影，不猜。
    // listModels 是异步 IPC（返回 Promise）：用 expect.poll 真正等它，不然 `.find` 落在 Promise 上、永远判成「不可用」。
    const usable = await expect.poll(() => win.evaluate(async (items) => {
      const rows = (await window.nomiDesktop?.modelCatalog?.listModels?.({})) || []
      return items.every((item) => rows.find((row) => row.vendorKey === item.vendorKey && row.modelKey === item.modelKey)?.availability?.usable === true)
    }, want), { timeout: STEP_MS }).toBe(true).then(() => true, () => false)
    if (!usable) throw new Error(`保存 key 之后这些模型没有全部可用：${want.map((item) => `${item.vendorKey}/${item.modelKey}`).join('、')}（没有验证这一步可补；一分钱没花）`)
    await win.evaluate(() => window.dispatchEvent(new CustomEvent('nomi-model-catalog-changed')))
    await closeSettings(win)
    return { vendorKey, keySaved: true, usableModels: want.map((item) => item.modelKey), viaVisibleOnboarding: true }
  } catch (error) {
    throw redactedError(error, secrets)
  }
}

/** 从被测 App 的目录里读出被授权的那几行（label 等），装成 lockSpendToModels 吃的形状。 */
export async function readAuthorizedRows(win, models) {
  const rows = await win.evaluate(() => window.nomiDesktop.modelCatalog.listModels({}))
  return models.map((want) => {
    const row = rows.find((candidate) => candidate.vendorKey === want.vendorKey && candidate.modelKey === want.modelKey)
    if (!row) throw new Error(`接入完成后目录里没有 ${want.vendorKey}/${want.modelKey}（一分钱没花）`)
    return { vendorKey: row.vendorKey, modelKey: row.modelKey, kind: row.kind, labelZh: row.labelZh }
  })
}

/**
 * 删隔离副本之前，把能解释「为什么没跑通」的日志拷进证据目录（key 打码）：被测 App 主进程日志
 * （`user-data/logs/*`）与 Agent lane 的会话记录 / 轨迹（项目 `.nomi/agent-sessions/**`）、制作 Run 事件。
 * 副本一删这些就没了——2026-10-16 真 key 首跑失败时正好因此查不了根因。返回拷了哪些文件（相对名）。
 */
export function collectAppLogs({ tempRoot, projectRoot, outDir, secrets, maxBytes = 8 * 1024 * 1024 }) {
  const sources = [
    [path.join(tempRoot, 'user-data', 'logs'), 'main-logs'],
    ...(projectRoot ? [[path.join(projectRoot, '.nomi', 'agent-sessions'), 'lane-sessions'], [path.join(projectRoot, '.nomi', 'runs'), 'runs']] : []),
  ]
  const copied = []
  const walk = (dir, label, rel = '') => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      const relName = path.posix.join(rel, entry.name)
      if (entry.isDirectory()) { walk(file, label, relName); continue }
      if (!entry.isFile() || !/\.(?:log|jsonl|ndjson|json|txt)$/i.test(entry.name) || fs.statSync(file).size > maxBytes) continue
      const target = path.join(outDir, 'app-logs', label, relName.split('/').join('__'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, redact(fs.readFileSync(file, 'utf8'), secrets))
      copied.push(path.posix.join(label, relName))
    }
  }
  for (const [dir, label] of sources) walk(dir, label)
  return copied
}
