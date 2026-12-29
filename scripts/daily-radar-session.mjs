#!/usr/bin/env node
// 每日雷达（SessionStart hook 的本体）：会话一开就把「用户反馈雷达」「供应商模型雷达」「模型文档漂移」「夜跑走查」的结果注入上下文，
// 再提醒「三日竞品雷达」。论文雷达改为按需（2026-10-01 用户拍板），不再每日提醒。
//
// 为什么从 CLAUDE.md 的一段指令改成 hook：必须每次发生的事写成 hook，不写成指令（调研报告 §一.2；官方：CLAUDE.md 是 advisory，
// hook 是 deterministic）。原先靠 agent 在第一条消息里自觉去跑，跑没跑、跑败了有没有说成「没有新东西」都没人管。
//
// 抓和看分开（stale-while-revalidate，RFC 5861）：开会话只读「最近一次成功」的结果并写明是哪天抓的，同时把抓取放到后台
// （`--fetch`：脱离会话、整台机器同时一个、上限 FETCH_LIMIT_MS）。抓多慢都不占开会话的时间。
//
// 三条不变量：
//  1. **没查成就明说，绝不能说成「没有新反馈 / 没有新模型」**。「最近一次成功」和「最近一次尝试」分两格存，失败只写后一格，
//     盖不掉上次成功的结果。还有几条反馈没人管由待分诊账回答，每次开会话现读。
//  2. **一台机器一天成功一次（夜跑当天会变，10 分钟后就重查），结果放仓库外，所有会话读同一份。** 用户反馈雷达的增量状态（seenKeys）是整台机器共享的：
//     若结果放在各自的 worktree 里，一天里第一个开起来的会话（常常是某个实施会话）会把「新反馈」吃掉，之后协调会话再跑就是
//     「新增 0 条」——从后门把「没看到」变成「没有新反馈」。所以结果在 intake 的缓存目录（NOMI_INTAKE_CACHE 可改）。
//     失败的不记成功，下次会话重试。
//  3. **hook 不许动工作树里任何文件**（含未跟踪文件）：运行结果都在仓库外；模型雷达的基线快照只由 --update-baseline 写；
//     hook 路径不发任何扣费请求，模型雷达只查公开文档索引。
// 细则见 docs/engineering/daily-radars.md。普通 stdout 在 SessionStart 会进上下文。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'
import { readInbox, untriagedItems } from './lib/intake-radar/inbox.mjs'
import { readState as readIntakeState, resolveCacheDir } from './lib/intake-radar/store.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'
import { isNightlyMachineComment } from './lib/nightlyIssueComment.mjs'

const TRIAGE = '分诊只由协调会话做；其他会话看到不动手、不写待办。'
const MODEL_TRIAGE_DOC = 'docs/engineering/daily-radars.md'
const lastLine = (text) => String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''
export const RADARS = [
  { key: 'intake', label: '用户反馈雷达', script: 'intake:radar', argv: ['scripts/intake-radar.mjs'], skill: 'nomi-intake-radar',
    // 版本健康判停也退出 1（发布流程靠它拦放量），但雷达是跑完了的：报告最后一行固定是结论（docs/release-process.md）。
    ranWithAlarm: (result) => result.status === 1 && lastLine(result.stdout).startsWith('停止放量：'),
    next: (hasSkill) => (hasSkill
      ? `待分诊不为 0 或有突增时，由协调会话起 nomi-intake-radar 技能分诊，记进待办后出账。${TRIAGE}`
      : `技能 nomi-intake-radar 在这台机器上没有，今天没法按技能分诊（不是没有新反馈）；把「待分诊 N 条」告诉协调会话。${TRIAGE}`) },
  { key: 'models', label: '供应商模型雷达', script: 'radar:models', argv: ['node_modules/tsx/dist/cli.mjs', 'scripts/model-radar.ts'],
    // 不恢复模型雷达的分诊技能（2026-10-01 用户拍板）：分诊一律按每日雷达细则，由协调会话手做。
    next: () => `有新增或未覆盖模型时按 ${MODEL_TRIAGE_DOC} 的分诊规则由协调会话处理；要接某个先出接入方案，点头后才写码；快照等用户看过再 -- --update-baseline。${TRIAGE}` },
  // 已接入模型的官方文档有没有变（指纹表 docs/research/model-radar/doc-fingerprints.json）：只读公开文档与不要 Key 的价目接口。
  // 读取入口：scripts/model-doc-drift.ts#FINGERPRINT_TABLE_PATH 与 scripts/model-doc-drift.ts#readFingerprintTable。
  // 要抓几百个地址，所以给更宽的摘要；「变了 / 没查成 / 新缺口」排在最前面。
  { key: 'docs', label: '模型文档漂移', script: 'radar:docs', argv: ['node_modules/tsx/dist/cli.mjs', 'scripts/model-doc-drift.ts'], tailLines: 12, tailChars: 1800,
    next: () => `变了 / 新缺口：协调会话按完整报告逐项对账，改档案另走任务；对完用 pnpm run radar:docs -- --accept <verdicts.json> 落表（不落表每天都会再报）。「今天没查成」不是「没变」。${TRIAGE}` },
  // 夜跑走查：同一套后台抓取。结果当天会变（凌晨看到的是前一晚，上午新一晚跑完），所以不是一天一次，过了 refreshMs 就重查。
  { key: 'nightly', label: '夜跑走查', argv: [fileURLToPath(import.meta.url), '--nightly-walk'], refreshMs: 10 * 60_000, tailLines: 40, tailChars: 4000,
    nothingNew: '没有新转红', manual: `gh issue list --search "夜跑走查失败 in:title"`,
    next: () => '新转红的由协调会话当天定责（走查过时 / 产品真坏 / 环境），其他会话看到不动手。' },
]
const TAIL_LINES = 14
const TAIL_CHARS = 1200
/** 后台抓取一轮的上限：到点结束整棵进程，记成失败。 */
export const FETCH_LIMIT_MS = 30 * 60_000
/** 持锁进程自己会在上限处收尾，超过这个时间还在的锁一定是死的（进程号可能已被别人复用）。 */
const LOCK_STALE_MS = FETCH_LIMIT_MS + 5 * 60_000
/** 读不出进程号的锁（刚建还没写进去 / 写坏了）过这么久才算死。 */
const LOCK_UNREADABLE_MS = 60_000
/** 上次成功在这么多个日历日以前 = 「超过一天没抓到」，要放到第一行说。 */
const STALE_DAYS = 2
/** 夜跑问题单标题里的固定词（scripts/nightly-walk-summary.mjs 的 ISSUE_TITLE；问题单号不写死，每次按标题找）。 */
const NIGHTLY_TITLE = '夜跑走查失败'
const NIGHTLY_NIGHTS = 3
const NIGHTLY_MAX_LISTED = 12
const NIGHTLY_WORKFLOW = 'nightly-walkthroughs.yml'
const DAY_MS = 24 * 60 * 60 * 1000
const COMPETITIVE_STALE_DAYS = 8
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** 待分诊行里最多列几个编号：开会话时扫一眼，全部的在报告里。 */
const TRIAGE_LINE_IDS = 5

const pad = (n) => String(n).padStart(2, '0')
export const localDate = (now) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const localTime = (now) => `${pad(now.getHours())}:${pad(now.getMinutes())}`
const stamp = (instant) => `${localDate(new Date(instant))} ${localTime(new Date(instant))}`

// Scrub before truncating child output, and again on display for already cached summaries.
export function cacheSummary(text, cacheDir) {
  const summary = String(text || '').replaceAll(path.resolve(cacheDir), '$NOMI_INTAKE_CACHE')
    .replace(/(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/\r\n]+[\\/](?:Library[\\/]Caches|\.cache|AppData[\\/]Local)[\\/]nomi-intake/g, '$NOMI_INTAKE_CACHE')
  if (!summary.includes('-radar')) return summary

  // Scan fixed markers once. Only the latest absolute start can own the next radar
  // directory. URLs, already masked paths and text delimiters cancel that start.
  const markers = /(?<radar>[\\/](?:model-radar|daily-radar)\b)|(?<![\w./\\:$-])(?:(?<root>(?:[A-Za-z]:)?[\\/](?!\s))|\$NOMI_INTAKE_CACHE)|:\/\/|[\r\n"<>|]|(?<quote>['`])(?=\s)/g
  let root = -1
  let from = 0
  const parts = []
  for (const { index, groups } of summary.matchAll(markers)) {
    if (groups.quote && groups.quote !== summary[root - 1]) continue
    if (groups.radar && root !== -1) {
      parts.push(summary.slice(from, root), '$NOMI_INTAKE_CACHE')
      from = index
    }
    if (groups.root) {
      const prev = index > 0 ? summary[index - 1] : ''
      const beforeQuote = index > 1 ? summary.slice(Math.max(0, index - 5), index - 1) : ''
      const insideDoubleQuotes = root > 0 && summary[root - 1] === '"'
      const interiorQuote = (prev === "'" || prev === '`') && root !== -1
        && (insideDoubleQuotes || /[\p{L}\p{M}\p{N}_`'-]$/u.test(beforeQuote))
      if (!interiorQuote) root = index
      continue
    }
    root = -1
  }
  return parts.join('') + summary.slice(from)
}

const tail = (text, cacheDir, { tailLines = TAIL_LINES, tailChars = TAIL_CHARS } = {}) => {
  const lines = cacheSummary(text, cacheDir).split('\n').map((l) => l.trimEnd()).filter(Boolean)
  const out = lines.slice(-tailLines).join('\n')
  return out.length > tailChars ? `…${out.slice(-tailChars)}` : out
}

/**
 * 技能在这台机器上有没有：仓库里 agent-skills/<名>/SKILL.md、项目 .claude/skills、用户目录 ~/.claude/skills 任一处。
 * 没有就不能叫人「去跑」它——叫人去跑一个不存在的东西，等于让这一步静悄悄地不发生（论文雷达最新一份就这么停在 09-07）。
 */
export function skillExists(name, { root, home = os.homedir(), exists = fs.existsSync } = {}) {
  return [
    path.join(root, 'agent-skills', name, 'SKILL.md'),
    path.join(root, '.claude', 'skills', name, 'SKILL.md'),
    path.join(home, '.claude', 'skills', name, 'SKILL.md'),
  ].some((file) => exists(file))
}

/** 雷达结果：intake 缓存目录（仓库外；NOMI_INTAKE_CACHE 可改，测试用）。只有后台抓取写。文件名和旧版不同：别的工作树还在跑旧钩子，共用一个名字会互相覆盖。 */
export function radarStateFile(env = process.env) {
  return path.join(resolveCacheDir(env), 'daily-radar-latest.json')
}

// 直接用 node 跑脚本本体（等价于 package.json 里 intake:radar / radar:models 的命令），不经 pnpm：
// hook 的 PATH 里不一定有 pnpm（Windows 上从 cmd 起子进程就找不到），而找不到它只会让雷达天天「没查成」。
function defaultRun(root, radar, limitMs) {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const done = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result) } }
    let child
    try {
      child = spawn(process.execPath, radar.argv, { cwd: root, windowsHide: true, ...processTreeSpawnOptions() })
    } catch (error) { return resolve({ status: null, stdout, stderr, error }) }
    const timer = setTimeout(async () => {
      settled = true
      let stopped = false
      try { stopped = await killProcessTree(child, 'SIGTERM') } catch { /* 未确认 */ }
      const error = Object.assign(new Error(stopped ? 'timeout' : 'timeout; cleanup unconfirmed'), { code: 'ETIMEDOUT' })
      resolve({ status: null, signal: 'SIGTERM', stdout, stderr, error })
    }, limitMs)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => done({ status: null, stdout, stderr, error }))
    child.on('close', (status, signal) => done({ status, signal, stdout, stderr }))
  })
}

export function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} }
}

/**
 * 「还有几条反馈没人管」。**每次开会话都现读账本**，不走缓存摘要：摘要是当时的数，
 * 这一行要回答的是现在。脚本跑败、拿缓存、退出码 1 都照样报，新反馈才不会从这些分支溜走。
 */
export function triageLine(cacheDir) {
  const inbox = readInbox(cacheDir)
  if (!inbox.exists) return '【待分诊】账还没建（还没有新版雷达成功跑过）；不是没有待分诊。手动跑 pnpm run intake:radar 就有了。'
  if (inbox.rebuilt) return '【待分诊】账文件读不出来；不是没有待分诊。下一轮 pnpm run intake:radar 会从缓存重建。'
  const pending = untriagedItems(inbox)
  // 账本只在雷达成功那一轮进账：写明它更新到什么时候，几天前的账不能当现在的读。
  const { lastRunAt } = readIntakeState(cacheDir)
  const asOf = lastRunAt ? `账本更新到 ${stamp(lastRunAt)}` : '账本更新到哪天不知道'
  if (pending.length === 0) return `【待分诊】0 条（${asOf}）。`
  const ids = pending.slice(0, TRIAGE_LINE_IDS).map((item) => item.id).join(' ')
  return `【待分诊】${pending.length} 条还没记进待办（${asOf}；最新：${ids}${pending.length > TRIAGE_LINE_IDS ? ' …' : ''}）。协调会话分诊后出账：pnpm run intake:radar -- --triaged <编号…> --todo <待办号或说明>。`
}

/** 报错原因进开工提示前去掉本机路径和凭据形状，只留第一行。 */
function safeReason(error) {
  const text = [error?.stderr, error?.message, error].map((v) => (v == null ? '' : String(v))).find((v) => v.trim())
  // 什么都没带的报错也要留下线索：说清拿到的是什么类型的值，不印一句没信息的话。
  if (!text) return `报错没有带任何文字（拿到的是 ${error === null ? 'null' : typeof error}）`
  const raw = text.split('\n').map((l) => l.trim()).find(Boolean)
  return raw.replace(/(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/]\S+/g, '<本机路径>').replace(/\b(?:gh[pousr]_|github_pat_)\w+/g, '<凭据>').slice(0, 160)
}

/**
 * 夜跑走查段的纯逻辑：issue = gh issue view 的 { body, comments }。返回 { ok: true, text } 或 { ok: false, why }。
 * 格式和 scripts/nightly-walk-summary.mjs 写的对齐：正文「本夜 / Nightly walkthroughs / 应跑」三行，评论里「新增红项」逐条。
 * 只读机器写的评论（带 lib/nightlyIssueComment.mjs 的隐藏标记）；人写的说明评论里提到「新增红项」不算。
 * 任何一处对不上都返回 ok:false——绝不把「读不懂」说成「没有新红」。
 */
export function nightlyWalkLine({ number, body, comments, now = new Date() }) {
  const tonight = /本夜：\[run (\d+)\]\(([^)]+)\)；SHA ([0-9a-f]{7,40})；(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/.exec(String(body ?? ''))
  const counts = /Nightly walkthroughs: (\d+)\/(\d+) passed; (\d+) failed; (\d+) skipped\./.exec(String(body ?? ''))
  const planned = /应跑 (\d+)，实收有效 (\d+)；绿 (\d+)，跳过 (\d+)，缺失 (\d+)。/.exec(String(body ?? ''))
  if (!tonight || !counts || !planned || !Array.isArray(comments)) return { ok: false, why: `问题单 #${number} 的正文格式和 nightly-walk-summary 写的对不上（本夜 / 应跑行读不出来）` }
  const verdict = /^## 【夜跑整体红】：(.+)$/m.exec(body)
  const runAt = new Date(tonight[4])
  const ageDays = Math.floor((now.getTime() - runAt.getTime()) / DAY_MS)
  const windowStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (NIGHTLY_NIGHTS - 1) * DAY_MS
  const newRedComments = comments.filter((c) => Date.parse(c?.createdAt) >= windowStart && isNightlyMachineComment(c?.body) && c.body.includes('新增红项'))
  const seen = new Map()
  for (const comment of newRedComments) {
    for (const line of String(comment.body).split('\n')) {
      const m = /^- (\S+?)：.*首红 SHA ([0-9a-f]{7,40}) \/.*上次绿 SHA (\S+?)；/.exec(line)
      if (m) seen.set(m[1], { walk: m[1], red: m[2].slice(0, 9), green: m[3] === 'unknown' ? '未知' : m[3].slice(0, 9) })
    }
  }
  // 性能场景冒烟的红单列：评论里 `- 性能场景 <id>：…`（走查那条正则要求名字后紧跟冒号，认不到这种，两边不会串）。
  const perfSeen = new Map()
  for (const comment of newRedComments) {
    for (const line of String(comment.body).split('\n')) {
      const m = /^- 性能场景 (\S+?)：.*首红 SHA ([0-9a-f]{7,40}) \/.*上次绿 SHA (\S+?)；/.exec(line)
      if (m) perfSeen.set(m[1], { walk: m[1], red: m[2].slice(0, 9), green: m[3] === 'unknown' ? '未知' : m[3].slice(0, 9) })
    }
  }
  const perfCounts = /Perf scenario smoke: (\d+)\/(\d+) have data; (\d+) no-data; (\d+) missing; (\d+) need real media/.exec(String(body ?? ''))
  const unparsed = newRedComments.some((c) => !/首红 SHA/.test(c.body))
  if (unparsed) return { ok: false, why: `问题单 #${number} 的「新增红项」评论格式和 nightly-walk-summary 写的对不上` }
  const list = [...seen.values()]
  const lines = [
    `最近一次跑完：${runAt.toISOString().slice(0, 10)}${ageDays >= 2 ? `（已是 ${ageDays} 天前，这两晚没有新结果）` : ''}，提交 ${tonight[3].slice(0, 9)}，结论：${verdict ? `红（${verdict[1]}）` : '绿'}（问题单 #${number}，run ${tonight[1]}）。`,
    `应跑 ${planned[1]}、绿 ${counts[1]}、红 ${counts[3]}、缺 ${planned[5]}（另跳过 ${planned[4]}）。`,
    list.length === 0
      ? `最近 ${NIGHTLY_NIGHTS} 晚新转红：0 条（夜跑写的评论里没有「新增红项」）。`
      : `最近 ${NIGHTLY_NIGHTS} 晚新转红 ${list.length} 条（名字 · 首红提交 · 上次绿提交）：`,
    ...list.slice(0, NIGHTLY_MAX_LISTED).map((e) => `- ${e.walk} · ${e.red} · ${e.green}`),
    ...(list.length > NIGHTLY_MAX_LISTED ? [`另有 ${list.length - NIGHTLY_MAX_LISTED} 条（全部见问题单 #${number} 的评论）`] : []),
    ...(perfCounts ? [`性能场景冒烟（单列，不计入上面的走查数）：有数 ${perfCounts[1]}/${perfCounts[2]}、没数 ${perfCounts[3]}、缺 ${perfCounts[4]}（另有 ${perfCounts[5]} 条需真素材、夜里不量）。`] : []),
    ...(perfSeen.size ? [`最近 ${NIGHTLY_NIGHTS} 晚性能场景新转红 ${perfSeen.size} 条（名字 · 首红提交 · 上次绿提交）：`, ...[...perfSeen.values()].slice(0, NIGHTLY_MAX_LISTED).map((e) => `- ${e.walk} · ${e.red} · ${e.green}`)] : []),
  ]
  return { ok: true, text: lines.join('\n') }
}

/**
 * 从 gh（只读）取夜跑问题单并解析；取不到 = { ok: false, why }。按标题找，不写死问题单号。
 * 问题单只写跑完的那次，所以另查定时运行：当天（UTC，和定时表同一把钟）那一晚还没跑完就明说，不拿前一晚的顶替。
 */
export function fetchNightlyWalk({ root, now = new Date(), gh = (args) => execGhReadSync(args, { cwd: root, timeout: 25_000 }) } = {}) {
  try {
    const found = JSON.parse(gh(['issue', 'list', '--state', 'open', '--search', `${NIGHTLY_TITLE} in:title`, '--json', 'number,title']))
    if (!Array.isArray(found)) return { ok: false, why: 'gh 返回的问题单列表读不出来' }
    if (found.length === 0) return { ok: false, why: `没找到标题含「${NIGHTLY_TITLE}」的开着的问题单（可能已恢复关闭，也可能标题变了）` }
    if (found.length > 1) return { ok: false, why: `标题含「${NIGHTLY_TITLE}」的开着的问题单有 ${found.length} 张，认不准是哪张` }
    const issue = JSON.parse(gh(['issue', 'view', String(found[0].number), '--json', 'body,comments']))
    const got = nightlyWalkLine({ number: found[0].number, body: issue.body, comments: issue.comments, now })
    if (!got.ok) return got
    const runs = JSON.parse(gh(['run', 'list', '--workflow', NIGHTLY_WORKFLOW, '--event', 'schedule', '--branch', 'main', '--limit', '5', '--json', 'databaseId,status,headSha,createdAt']))
    if (!Array.isArray(runs)) return { ok: false, why: 'gh 返回的夜跑运行列表读不出来' }
    const day = now.toISOString().slice(0, 10)
    const tonight = runs.find((run) => String(run.createdAt).startsWith(day))
    let note = null
    if (tonight?.status !== 'completed') {
      const running = tonight ? `（run ${tonight.databaseId}，提交 ${String(tonight.headSha).slice(0, 9)}）` : '（定时运行还没起）'
      note = `今晚的还没跑完：${day}（UTC）这一晚${running}。下面是上一次跑完的，不是今晚的。`
    } else if (!got.text.includes(`run ${tonight.databaseId}）`)) {
      note = `今晚的 run ${tonight.databaseId} 已结束，但结果还没写进问题单；下面不是这一次的。`
    }
    return note ? { ok: true, text: `${note}\n${got.text}` } : got
  } catch (error) {
    return { ok: false, why: safeReason(error) }
  }
}

/** 解析严格合法的 YYYY-MM-DD 为 UTC 零点毫秒；无效日历日（如 2026-02-30）返回 null。 */
function parseUtcDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return null
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null
}

/**
 * 扫描私有仓 research/competitive/ 里最新一份含 report.md 的日期目录（只读）。
 * 忽略非法日期、.run-lock 或只有 checkpoint.md 的未完成目录。
 */
export function latestCompetitiveReportDate(competitiveDir, { readdir = fs.readdirSync, exists = fs.existsSync } = {}) {
  let entries
  try { entries = readdir(competitiveDir, { withFileTypes: true }) } catch { return null }
  const dates = []
  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry.name
    if (typeof entry !== 'string' && !entry.isDirectory()) continue
    if (parseUtcDate(name) === null) continue
    if (exists(path.join(competitiveDir, name, 'report.md'))) dates.push(name)
  }
  return dates.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[0] ?? null
}

/**
 * 三日竞品雷达的提醒句与新鲜度门岗。产出只落私有仓（用户 2026-10-15 拍板）：本机位置读 NOMI_PRIVATE_REPO，
 * 没设 / 目录不对 = 明说「今天没查成」，绝不落回公开仓——公开仓这边没有任何可写的输出位置。
 */
export function competitiveRadarLine({ hasSkill, privateRepo, dirExists = fs.existsSync, readdir = fs.readdirSync, now = new Date() }) {
  if (!hasSkill) return '【三日竞品雷达】技能 nomi-competitive-radar 在这台机器上没有，今天没查成（不是没有更新）；由协调会话处理。'
  const competitiveDir = privateRepo ? path.join(privateRepo, 'research', 'competitive') : ''
  if (!privateRepo || !dirExists(competitiveDir)) {
    return '【三日竞品雷达】今天没查成：环境变量 NOMI_PRIVATE_REPO 没设，或指向的私有仓里没有 research/competitive/（不是没有更新）。产出只能落私有仓，不会落回公开仓；设好后由协调会话处理。'
  }
  const latestDate = latestCompetitiveReportDate(competitiveDir, { readdir, exists: dirExists })
  if (latestDate === null) {
    return '【三日竞品雷达】红：私有仓 research/competitive/ 里没有找到任何 report.md（不是没有更新）；由协调会话补跑。'
  }
  const ageDays = Math.floor((parseUtcDate(localDate(now)) - parseUtcDate(latestDate)) / DAY_MS)
  if (ageDays > COMPETITIVE_STALE_DAYS) {
    return `【三日竞品雷达】红：已停更（最新报告停在 ${latestDate}，距今 ${ageDays} 天，超过 ${COMPETITIVE_STALE_DAYS} 天阈值）。请协调会话补跑 nomi-competitive-radar。`
  }
  return `【三日竞品雷达】正常（最新报告 ${latestDate}，距今 ${ageDays} 天 ≤ ${COMPETITIVE_STALE_DAYS} 天）。只由协调会话做：首轮检查到期 / 未完成周期（nomi-competitive-radar；对标名单与全部产出在私有仓的 research/competitive/，报告落 <日期>/）；绝不在公开主仓提交、绝不开公开 PR；失败不能记「无更新」，研究建议不能自动变成开发或发布授权。`
}

/**
 * 官网群码到期提醒。check-community-qr 要读官网内容整棵树（含 src/ 文案），只在需要时才加载：
 * 读不到（树不全 / 内容坏了）就明说「今天没查成」，绝不一声不吭，也不让开场雷达崩。
 */
export async function communityQrLinesOrWhy(nowMs) {
  try {
    const { communityQrLines } = await import('./marketing/community-qr.mjs')
    return communityQrLines(nowMs)
  } catch (error) {
    return [`今天没查成：${safeReason(error)}。这不等于群码没到期——请核对 scripts/marketing/content.mjs 的 groupQr.expires。`]
  }
}

/** 欠账跟着本检出走。和群码一样每次开场现读，损坏、缺本或日期非法都要明说。 */
export async function expiredDebtLinesOrWhy(root, now) {
  try {
    const { expiredDebtReminder, loadDatedDebts, todayUtc, upcomingDatedDebts } = await import('./lib/datedDebts.mjs')
    const debts = loadDatedDebts(root, { required: true })
    return upcomingDatedDebts(debts, todayUtc(process.env, now))
      .filter((debt) => debt.state === 'expired')
      .map(expiredDebtReminder)
  } catch (error) {
    return ['今天没查成：' + safeReason(error) + '。请核对框架、基线和概念登记。']
  }
}

/** 超过一天没抓到的雷达（含从没抓到过的）——放在整段第一行。 */
function staleLine(radars, today) {
  const parts = RADARS.flatMap((radar) => {
    const success = radars[radar.key]?.success
    if (!success) return [`${radar.label}还从没抓到过`]
    const days = Math.floor((parseUtcDate(today) - parseUtcDate(localDate(new Date(success.at)))) / DAY_MS)
    return days >= STALE_DAYS ? [`${radar.label}已经 ${days} 天没抓到，下面是 ${stamp(success.at)} 的`] : []
  })
  return parts.length ? `【每日雷达】${parts.join('；')}。不是没有新东西。` : null
}

function radarLines(radar, entry, { fetching, refreshing, hasSkill }) {
  const { success, attempt } = entry ?? {}
  const lines = []
  if (success) {
    const about = radar.script ? `（新增数以当时为准；要重跑：pnpm run ${radar.script}）` : '（gh 只读）'
    lines.push(`【${radar.label}】${stamp(success.at)} 抓的${about}${success.alarmed ? '，版本健康判停（退出码 1 是这个结论，不是脚本报错）' : ''}：`)
    lines.push(success.text)
  } else {
    lines.push(`【${radar.label}】还没抓到过。**不是没有新东西**——不要说成「${radar.nothingNew ?? '没有新反馈 / 没有新模型'}」。手动跑：${radar.manual ?? `pnpm run ${radar.script}`}`)
  }
  // 成功之后（或从没成功时）最近一次尝试的下场：没成、或没跑完就断了。
  const newer = attempt && (!success || attempt.at > success.at)
  if (newer && attempt.ok === false) {
    lines.push(`${stamp(attempt.at)} 那次没查成：${attempt.why}。${success ? '上面是更早成功那次的。' : ''}`)
    if (attempt.detail) lines.push(attempt.detail)
  } else if (newer && attempt.ok === null && !fetching) {
    lines.push(`${stamp(attempt.at)} 起的那次抓取没跑完就断了，没查成。`)
  }
  if (refreshing) lines.push('后台正在重查，下一次开会话看得到。')
  if (success) lines.push(`→ ${radar.next(radar.skill ? hasSkill(radar.skill) : true)}`)
  return lines
}

/** 开会话看到的那段字（不抓任何东西）：state = 后台抓取写的结果；fetching = 后台此刻有没有在抓。 */
export async function sessionReport({ root, now = new Date(), state = {}, fetching = false, hasSkill = (name) => skillExists(name, { root }), privateRepo = process.env.NOMI_PRIVATE_REPO, dirExists = fs.existsSync, readdir = fs.readdirSync, cacheDir = resolveCacheDir(), readTriageLine = () => triageLine(cacheDir), qrLines = () => communityQrLinesOrWhy(now.getTime()) }) {
  const today = localDate(now)
  const radars = state.radars ?? {}
  const lines = [staleLine(radars, today)].filter(Boolean)
  lines.push(...(await expiredDebtLinesOrWhy(root, now)).map((line) => `【已过期欠账】${line}`))
  if (fetching && RADARS.some((radar) => !radar.refreshMs && isDue(radar, state, now))) lines.push('【每日雷达】今天的还没抓齐，后台正在抓（不占这次会话）；抓完后再开会话就能看到。')
  for (const radar of RADARS) lines.push(...radarLines(radar, radars[radar.key], { fetching, refreshing: fetching && Boolean(radar.refreshMs && radars[radar.key]?.success) && isDue(radar, state, now), hasSkill }))
  lines.splice(lines.findIndex((line) => line.startsWith(`【${RADARS[1].label}】`)), 0, readTriageLine())

  // 官网群码到期前 3 天起每次开场都提；平时无输出。
  for (const line of await qrLines()) lines.push(`【官网群码】${line}`)

  lines.push(competitiveRadarLine({ hasSkill: hasSkill('nomi-competitive-radar'), privateRepo, dirExists, readdir, now }))
  return cacheSummary(lines.join('\n'), cacheDir)
}

const processAlive = (pid) => {
  try { process.kill(pid, 0); return true } catch (error) { return error?.code === 'EPERM' }
}

/** 锁里写着持有者的进程号：进程没了、或老过任何一轮抓取能活的时间，才算过期。 */
function lockIsStale(lockFile, now) {
  let age
  let pid
  try {
    age = now - fs.statSync(lockFile).mtimeMs
    pid = Number(fs.readFileSync(lockFile, 'utf8').split(':', 1)[0])
  } catch { return false }
  if (!Number.isInteger(pid) || pid <= 0) return age > LOCK_UNREADABLE_MS
  return !processAlive(pid) || age > LOCK_STALE_MS
}

export const lockHeld = (lockFile, now = Date.now()) => fs.existsSync(lockFile) && !lockIsStale(lockFile, now)

const lockOwner = (token) => token === undefined ? String(process.pid) : `${process.pid}:${token}`

export function ownsLock(lockFile, ownerToken) {
  try { return fs.readFileSync(lockFile, 'utf8') === lockOwner(ownerToken) } catch { return false }
}

/** 字符串令牌区分每轮持锁，保留原来第二参数传毫秒时间的调用。 */
export function tryLock(lockFile, ownerToken) {
  const now = typeof ownerToken === 'number' ? ownerToken : Date.now()
  const owner = lockOwner(typeof ownerToken === 'number' ? undefined : ownerToken)
  const create = () => {
    try { fs.writeFileSync(lockFile, owner, { flag: 'wx' }); return true } catch { return false }
  }
  try { fs.mkdirSync(path.dirname(lockFile), { recursive: true }) } catch { return false }
  if (create()) return true
  if (!lockIsStale(lockFile, now)) return false
  // 接手过期锁再互斥一层：两个进程同时判过期时，后删的那个会把先到者刚建的新锁删掉。
  const takeover = `${lockFile}.takeover`
  try { if (now - fs.statSync(takeover).mtimeMs > LOCK_UNREADABLE_MS) fs.rmSync(takeover, { force: true }) } catch { /* 没有 */ }
  try { fs.closeSync(fs.openSync(takeover, 'wx')) } catch { return false }
  try {
    if (lockIsStale(lockFile, now)) fs.rmSync(lockFile, { force: true })
    return create()
  } finally {
    fs.rmSync(takeover, { force: true })
  }
}
export function unlock(lockFile, ownerToken) {
  if (ownerToken !== undefined && !ownsLock(lockFile, ownerToken)) return
  try { fs.rmSync(lockFile, { force: true }) } catch { /* 已释放 */ }
}

/** 该不该再抓：一般一天成功一次；带 refreshMs 的（结果当天会变）过了这么久就重查。 */
function isDue(radar, state, now) {
  const at = state.radars?.[radar.key]?.success?.at
  if (!at) return true
  return radar.refreshMs ? now - Date.parse(at) >= radar.refreshMs : localDate(new Date(at)) !== localDate(now)
}

/**
 * 后台抓取一轮（`--fetch`）：到期的雷达**并行**跑，每个跑完就落盘——慢的那个超时不连累已经成功的。
 * 拿不到锁 = 别人正在抓，直接走。
 */
export async function fetchRadars({ root, env = process.env, now = () => new Date(), run = defaultRun, limitMs = FETCH_LIMIT_MS }) {
  const stateFile = radarStateFile(env)
  const cacheDir = path.dirname(stateFile)
  const lockFile = `${stateFile}.lock`
  if (!tryLock(lockFile)) return
  try {
    const state = { radars: { ...readState(stateFile).radars } }
    const save = (key, patch) => {
      state.radars[key] = { ...state.radars[key], ...patch }
      writeFileAtomicSync(stateFile, JSON.stringify(state))
    }
    const due = RADARS.filter((radar) => isDue(radar, state, now()))
    await Promise.all(due.map(async (radar) => {
      const at = now().toISOString()
      const started = Date.now()
      save(radar.key, { attempt: { at, ok: null } })
      const result = await run(root, radar, limitMs)
      const seconds = Math.round((Date.now() - started) / 1000)
      const alarmed = radar.ranWithAlarm?.(result) === true
      if (result.status === 0 || alarmed) {
        save(radar.key, { success: { at, seconds, alarmed, text: tail(result.stdout, cacheDir, radar) || '（脚本没有输出）' }, attempt: { at, ok: true, seconds } })
        return
      }
      const why = result.error?.code === 'ETIMEDOUT' || result.signal ? `超时（>${limitMs / 1000}s）`
        : result.error ? `没能启动：${cacheSummary(result.error.message, cacheDir)}`
          : `脚本退出码 ${result.status}`
      save(radar.key, { attempt: { at, ok: false, seconds, why, detail: tail(result.stderr || result.stdout, cacheDir, radar) } })
    }))
  } finally {
    unlock(lockFile)
  }
}

/** 起一个脱离本会话的抓取进程：自成进程组 / 控制台，不继承任何管道，会话关掉它照跑（Node: options.detached + unref）。 */
export function startBackgroundFetch({ root, env = process.env, spawnImpl = spawn }) {
  const child = spawnImpl(process.execPath, [fileURLToPath(import.meta.url), '--fetch'], {
    cwd: root, env: { ...env, CLAUDE_PROJECT_DIR: root }, detached: true, stdio: 'ignore', windowsHide: true,
  })
  child.on?.('error', () => { /* 起不来 = 结果不会更新，下次开会话第一行照实说几天没抓到 */ })
  child.unref()
}

/** 会话级入口：只读结果，需要就起后台抓取。测试通过 env.NOMI_INTAKE_CACHE 指到临时目录。 */
export async function runSession({ root, env = process.env, now = () => new Date(), startFetch = startBackgroundFetch, ...options }) {
  const stateFile = radarStateFile(env)
  const instant = now()
  const state = readState(stateFile)
  let fetching = lockHeld(`${stateFile}.lock`)
  if (!fetching && RADARS.some((radar) => isDue(radar, state, instant))) {
    startFetch({ root, env })
    fetching = true
  }
  return sessionReport({ root, now: instant, state, fetching, cacheDir: path.dirname(stateFile), ...options })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.env.CLAUDE_PROJECT_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  // 文本实验固定钩子时刻，让本地缓存日和群码提醒共用同一时钟。
  const instant = process.env.NOMI_RADAR_NOW
  const now = instant ? () => new Date(instant) : undefined
  if (process.argv.includes('--nightly-walk')) {
    // 后台抓取里的一员，和别的雷达一样：成功打到 stdout，没查成打到 stderr 并退出 1。
    const got = fetchNightlyWalk({ root, now: now?.() })
    ;(got.ok ? process.stdout : process.stderr).write(`${got.ok ? got.text : got.why}\n`)
    process.exitCode = got.ok ? 0 : 1
  } else if (process.argv.includes('--fetch')) {
    fetchRadars({ root, now }).then(() => process.exit(0), () => process.exit(1))
  } else {
    runSession({ root, now })
      .then((text) => process.stdout.write(`${text}\n`))
      .catch((error) => process.stdout.write(`【每日雷达】今天没查成：雷达 hook 自己出错（${cacheSummary(safeReason(error), resolveCacheDir())}）。不是没有新东西；请手动跑 pnpm run intake:radar 与 pnpm run radar:models。\n`))
      .finally(() => process.exit(0))
  }
}
