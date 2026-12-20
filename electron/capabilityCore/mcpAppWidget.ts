// 能力核 · MCP Apps 活生成 widget（GUI 宿主内嵌的 Nomi 活面板）。
//
// 协议依据（R5 实查 2026-08-02，来源 modelcontextprotocol/ext-apps `specification/2026-01-26/apps.mdx`
// = MCP Apps 扩展 SEP-1865，扩展 id `io.modelcontextprotocol/ui`，Stable 2026-01-26）：
//  - 工具经 `_meta.ui.resourceUri` 指向一个 `ui://` 资源（预声明，非塞进 tool result）。
//  - 该资源经 `resources/read` 返回，mimeType 必须是 `text/html;profile=mcp-app`，text=自包含 HTML。
//  - 宿主把 tool 的 `structuredContent` 经 `ui/notifications/tool-result` postMessage 注入 iframe。
//  - iframe 作为 MCP 客户端，用 JSON-RPC over window.parent.postMessage 与宿主通信
//    （ui/initialize → ui/notifications/initialized；ui/notifications/size-changed；ui/open-link…）。
//
// 本 widget = 「Nomi 活生成」：把 ProductionRun 状态在宿主对话里内嵌成 Nomi 风格活面板——
// 标题 + 逐镜缩略图（带状态徽标）+「在 Nomi 中打开」。宿主不支持该扩展时 tool 仍回文本兜底。
// 纯字符串（无 electron/DOM 依赖）→ 可裸 node 单测 serving，也可独立浏览器渲染截图验。
import { projectGenerationRecovery, type GenerationRecoveryProjection } from './generationRecoveryProjection'

import { generationView, safeMediaUrl } from './mcpOperationResult'
import { L, type ResultLocale } from './mcpToolResultsFormat'

/** run 级深链严格形（`nomi://project/{id}/run/{id}[?artifact={id}]`）。 */
const RUN_DEEP_LINK_RE = /^nomi:\/\/project\/[A-Za-z0-9._-]+\/run\/[A-Za-z0-9._-]+(?:\?artifact=[A-Za-z0-9._-]+)?$/

/** widget 资源的 ui:// uri（预声明；tool 的 _meta.ui.resourceUri 指向它）。 */
export const NOMI_LIVE_DRAFT_UI_URI = 'ui://nomi/live-draft.html'
/** MCP Apps 规范锁定的 widget mimeType（唯一合法值，2026-01-26）。 */
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app'
/** 客户端/宿主在 initialize 声明的 UI 扩展 id（据此判断宿主是否会渲染 widget）。 */
export const MCP_UI_EXTENSION_ID = 'io.modelcontextprotocol/ui'

/**
 * widget 要渲染的数据形状（tool 经 structuredContent.nomiRun 下发；widget 读它渲染）。
 */
export type NomiDraftShot = {
  index?: number
  title?: string
  /** queued=排队｜running=生成中｜success=已出｜error=失败。 */
  status?: 'queued' | 'running' | 'success' | 'error'
  kind?: 'image' | 'video'
  /** 缩略图 URL（可能被宿主 CSP 拦；widget onerror 优雅降级为占位）。 */
  thumbnailUrl?: string
  videoUrl?: string
}
/**
 * B6 · 等待中的门（widget gate 卡）。direction=方向门（候选单选，卡内可批）｜sample=样片门（上方缩略图
 * 即样片，卡内可批）｜contract/export=钱与导出（卡内只读——金额确认走弹窗/对话双路，不给一键批钱）。
 */
type NomiDraftGate = {
  gateId: string
  kind: 'direction' | 'sample' | 'contract' | 'export' | 'stage'
  title?: string
  summary?: string
  candidates?: Array<{ key: string; title: string; oneLiner?: string }>
}
export type NomiDraftState = {
  kind?: 'generation' | 'reference' | 'plan' | 'production'
  title?: string
  status?: 'running' | 'succeeded' | 'cancelled' | 'failed' | 'available' | 'unknown'
  message?: string
  shots?: NomiDraftShot[]
  chips?: string[]
  projectId?: string
  projectName?: string
  /** 深链：宿主支持 ui/open-link 时「在 Nomi 中打开」跳这里。 */
  deepLink?: string
  runId?: string
  /** 第一个 waiting 门；卡内渲染确认区（样张桌面形态贰/肆幕）。 */
  gate?: NomiDraftGate
  /** Shared degraded-provider recovery projection; the widget only explains it, never retries. */
  recovery?: GenerationRecoveryProjection
}

/** Convert a safe MCP production projection into the compact widget state. */
export function buildNomiRunFromProjection(args: {
  projectId?: string
  runId?: string
  result: unknown
  locale?: ResultLocale
}): NomiDraftState {
  const en = args.locale === 'en'
  const value = (args.result && typeof args.result === 'object' && !Array.isArray(args.result))
    ? args.result as Record<string, unknown>
    : {}
  if (value.kind === 'generation' || value.operation || value.operationId || value.started) {
    const view = generationView(value, args, args.locale)
    const chips = Array.isArray(value.chips) ? value.chips.filter((chip): chip is string => typeof chip === 'string') : view.chips
    const status = view.status === 'succeeded' || view.status === 'cancelled' ? view.status
      : ['failed', 'needs_attention'].includes(view.status) ? 'failed'
      : ['running', 'submitted', 'pending', 'queued'].includes(view.status) ? 'running' : 'unknown'
    return {
      kind: 'generation', title: view.model || 'Nomi', status, chips,
      projectId: view.projectId, runId: view.operationId, deepLink: view.openInNomi,
      message: typeof value.message === 'string' ? value.message : view.message || undefined,
      shots: view.media.map((item, i) => {
        const previewImage = item.kind === 'video' ? item.poster : (item.poster ?? item.url)
        return {
          index: i + 1, kind: item.kind,
          status: status === 'succeeded' ? 'success' : status === 'running' ? 'running' : 'error',
          ...(previewImage ? { thumbnailUrl: previewImage } : {}),
          ...(item.kind === 'video' && item.poster !== item.url ? { videoUrl: item.url } : {}),
        }
      }),
    }
  }
  const rawStatus = String(value.status || '')
  const isArtifactProjection = typeof value.artifactId === 'string'
  const status: NomiDraftState['status'] = rawStatus === 'completed' || rawStatus === 'succeeded'
    ? 'succeeded'
    : rawStatus === 'cancelled' || rawStatus === 'failed' || rawStatus === 'needs_attention'
      ? 'failed'
      : ['running', 'exporting', 'pausing'].includes(rawStatus) || (rawStatus === 'ready' && !isArtifactProjection)
        ? 'running'
        : ['candidate', 'ready', 'adopted'].includes(rawStatus)
          ? 'available'
          : rawStatus.startsWith('awaiting_') || rawStatus === 'draft' || rawStatus === 'paused'
            ? 'available'
            : 'unknown'
  const projectId = typeof value.projectId === 'string' ? value.projectId : args.projectId
  const runId = typeof value.runId === 'string' ? value.runId : args.runId
  const playbook = value.playbook && typeof value.playbook === 'object' ? value.playbook as Record<string, unknown> : {}
  const artifacts = Array.isArray(value.artifacts) ? value.artifacts as Array<Record<string, unknown>> : []
  const jobs = Array.isArray(value.jobs) ? value.jobs as Array<Record<string, unknown>> : []
  const unknownJob = jobs.find((job) => job.status === 'submission_unknown')
  const cancelRequestedJob = jobs.find((job) => job.status === 'cancel_requested')
  const recoveryProfile = value.providerCapabilityProfile === 'full_recovery' || value.providerCapabilityProfile === 'observe_only'
    ? value.providerCapabilityProfile
    : 'submit_only'
  const recovery = unknownJob
    ? projectGenerationRecovery({ state: 'submission_unknown', profile: recoveryProfile, locale: args.locale })
    : cancelRequestedJob
      ? projectGenerationRecovery({ state: 'cancel_requested', profile: recoveryProfile, locale: args.locale })
      : undefined
  // run 路预览 URL 走共用校验器（0b）：artifact 预览在服务侧只出①nomi-local②签名 127.0.0.1 两形，行为与旧
  // 内联版一致（一般 https 不会出现在这条路），但改用同一把尺子后生成路也能复用、两路不再各写一份。
  const safePreviewUrl = safeMediaUrl
  const previewArtifacts = artifacts
    .filter((artifact) => {
      const preview = artifact.preview && typeof artifact.preview === 'object' ? artifact.preview as Record<string, unknown> : {}
      return Boolean(safePreviewUrl(preview.url))
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 1)
  const shots = previewArtifacts.map((artifact, index) => {
    const preview = artifact.preview && typeof artifact.preview === 'object' ? artifact.preview as Record<string, unknown> : {}
    const previewUrl = safePreviewUrl(preview.url)
    return {
      index: index + 1,
      title: typeof artifact.kind === 'string' ? artifact.kind : `${en ? 'Artifact' : '产物'} ${index + 1}`,
      status: artifact.status === 'ready' || artifact.status === 'adopted' ? 'success' as const : 'queued' as const,
      kind: artifact.kind === 'video' ? 'video' as const : 'image' as const,
      ...(previewUrl ? { thumbnailUrl: previewUrl } : {}),
    }
  })
  const ownPreview = value.preview && typeof value.preview === 'object' ? value.preview as Record<string, unknown> : undefined
  if (shots.length === 0 && ownPreview?.url && typeof value.kind === 'string') {
    const previewUrl = safePreviewUrl(ownPreview.url)
    if (previewUrl) shots.push({ index: 1, title: String(value.kind), status: value.status === 'ready' || value.status === 'adopted' ? 'success' as const : 'queued' as const, kind: value.kind === 'video' ? 'video' as const : 'image' as const, thumbnailUrl: previewUrl })
  }
  // B6：第一个 waiting 门 → widget gate 卡（候选文本已经过 service 投影的 sanitizer）。
  const gatesRaw = Array.isArray(value.gates) ? value.gates as Array<Record<string, unknown>> : []
  const waitingGate = gatesRaw.find((candidate) => candidate.status === 'waiting')
  let gate: NomiDraftGate | undefined
  if (waitingGate) {
    const gateId = String(waitingGate.gateId || '')
    const rawCandidates = Array.isArray(waitingGate.directionCandidates)
      ? (waitingGate.directionCandidates as Array<Record<string, unknown>>)
          .filter((candidate) => typeof candidate.key === 'string' && typeof candidate.title === 'string')
          .map((candidate) => ({
            key: String(candidate.key),
            title: String(candidate.title),
            ...(typeof candidate.oneLiner === 'string' ? { oneLiner: candidate.oneLiner } : {}),
          }))
      : []
    const gateKind: NomiDraftGate['kind'] = rawCandidates.length
      ? 'direction'
      : gateId.startsWith('gate-sample-')
        ? 'sample'
        : waitingGate.scope === 'budget_envelope'
          ? 'contract'
          : waitingGate.scope === 'export' ? 'export' : 'stage'
    gate = {
      gateId,
      kind: gateKind,
      ...(typeof waitingGate.title === 'string' && waitingGate.title ? { title: waitingGate.title } : {}),
      ...(typeof waitingGate.summary === 'string' && waitingGate.summary ? { summary: waitingGate.summary } : {}),
      ...(rawCandidates.length ? { candidates: rawCandidates } : {}),
    }
  }
  const latestEvent = Array.isArray(value.events) ? (value.events as Array<Record<string, unknown>>).at(-1) : undefined
  const candidateDeepLink = typeof value.openInNomi === 'string' ? value.openInNomi : ''
  const deepLink = RUN_DEEP_LINK_RE.test(candidateDeepLink)
    ? candidateDeepLink
    : (projectId && runId ? `nomi://project/${encodeURIComponent(projectId)}/run/${encodeURIComponent(runId)}` : undefined)
  const fallbackMessage = recovery?.message || (status === 'unknown'
    ? (en ? 'Nomi returned no status for this run.' : '已查询 Nomi，当前结果未提供运行状态。')
    : status === 'available'
      ? (en ? 'The result is ready. No spending or export was approved automatically.' : 'Nomi 已准备好当前结果，未自动批准付费或导出。')
      : undefined)
  return {
    kind: 'production',
    title: `Nomi · ${typeof playbook.name === 'string' ? playbook.name : en ? 'Production run' : '制作 Run'}`,
    status,
    ...(typeof latestEvent?.message === 'string' && latestEvent.message
      ? { message: latestEvent.message }
      : fallbackMessage ? { message: fallbackMessage } : {}),
    shots,
    ...(projectId ? { projectId } : {}),
    ...(runId ? { runId } : {}),
    ...(deepLink ? { deepLink } : {}),
    ...(gate ? { gate } : {}),
    ...(recovery ? { recovery } : {}),
  }
}

/**
 * 自包含 widget HTML（inline CSS/JS，CSP 下无外部依赖）。Nomi 调色板经 oklch + prefers-color-scheme
 * 光/暗双模（与 tailwind.config 一致），亦响应宿主 ui/notifications/host-context-changed 的主题。
 */
function liveDraftWidgetHtml(locale: ResultLocale): string {
  const label = (zh: string, en: string) => L({ locale }, zh, en)
  const title = label('Nomi 活生成', 'Nomi Live Draft')
  const labels = {
    title,
    production: label('Nomi 制作 Run', 'Nomi Production Run'),
    waiting: label('等你确认', 'Awaiting approval'),
    shot: label('镜', 'Shot'),
    video: label('视频', 'Video'),
    image: label('画面', 'Image'),
    unavailable: label('缩略图无法在此加载', 'Preview unavailable here'),
    project: label('项目：', 'Project: '),
    unsupported: label('这个宿主暂不支持卡内确认——去 Nomi 或在对话里说即可。', 'This host cannot confirm here. Continue in Nomi or in the chat.'),
    submitting: label('提交中…', 'Submitting…'),
    batch: label('满意，继续批量', 'Continue with batch'),
    approve: label('批准并继续', 'Approve and continue'),
    submitted: label('已提交决定，等待 Nomi 状态刷新…', 'Decision submitted. Waiting for an update from Nomi…'),
  }
  const statusLabels = {
    running: label('进行中', 'In progress'), succeeded: label('已完成', 'Completed'), cancelled: label('已取消', 'Cancelled'),
    failed: label('需要处理', 'Needs attention'), available: label('可查看', 'Available'), unknown: label('状态未知', 'Status unknown'),
  } satisfies Record<NonNullable<NomiDraftState['status']>, string>
  const shotLabels = {
    queued: label('排队', 'Queued'), running: label('生成中', 'Generating'), success: label('已出', 'Ready'), error: label('失败', 'Failed'),
  } satisfies Record<NonNullable<NomiDraftShot['status']>, string>
  const gateHints = {
    direction: label('选一个方向；批准前不会调用付费模型。', 'Choose a direction. Paid models will only run after approval.'),
    sample: label('上方就是样片；满意就继续批量，不满意去 Nomi 调整。', 'Review the sample above. Continue with the batch or adjust it in Nomi.'),
    contract: label('预算确认在 Nomi 弹窗或对话里完成（金额不做卡内一键批）。', 'Confirm the budget in Nomi or in the chat. This panel cannot approve spending.'),
    export: label('导出确认在 Nomi 或对话里完成。', 'Confirm the export in Nomi or in the chat.'),
    stage: label('这一步确认在 Nomi 或对话里完成。', 'Confirm this step in Nomi or in the chat.'),
  } satisfies Record<NomiDraftGate['kind'], string>
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  :root {
    --paper: oklch(1 0 0);
    --ink: oklch(0.22 0.01 80);
    --ink-80: oklch(0.32 0.01 80);
    --ink-60: oklch(0.50 0.01 80);
    --ink-40: oklch(0.68 0.01 80);
    --line: oklch(0.90 0.005 80);
    --soft: oklch(0.97 0.003 80);
    --accent: oklch(0.55 0.13 250);
    /* Mix with paper in sRGB. In OKLCH the paper hue turns the success badge orange.
       See --nomi-accent-soft in tailwind.config.ts. */
    --accent-soft: color-mix(in srgb, var(--accent) 12%, var(--paper));
    --ok: oklch(0.60 0.13 150);
    --err: oklch(0.58 0.18 25);
    --radius: 12px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --paper: oklch(0.235 0.007 80);
      --ink: oklch(0.93 0.006 85);
      --ink-80: oklch(0.84 0.006 85);
      --ink-60: oklch(0.70 0.006 85);
      --ink-40: oklch(0.62 0.006 85);
      --line: oklch(0.34 0.006 85);
      --soft: oklch(0.30 0.006 85);
      --accent: oklch(0.70 0.13 250);
      --accent-soft: color-mix(in srgb, var(--accent) 26%, var(--paper));
    }
  }
  html.nomi-dark {
    --paper: oklch(0.235 0.007 80); --ink: oklch(0.93 0.006 85); --ink-80: oklch(0.84 0.006 85);
    --ink-60: oklch(0.70 0.006 85); --ink-40: oklch(0.62 0.006 85); --line: oklch(0.34 0.006 85);
    --soft: oklch(0.30 0.006 85); --accent: oklch(0.70 0.13 250);
    --accent-soft: color-mix(in srgb, var(--accent) 26%, var(--paper));
  }
  html.nomi-light {
    --paper: oklch(1 0 0); --ink: oklch(0.22 0.01 80); --ink-80: oklch(0.32 0.01 80);
    --ink-60: oklch(0.50 0.01 80); --ink-40: oklch(0.68 0.01 80); --line: oklch(0.90 0.005 80);
    --soft: oklch(0.97 0.003 80); --accent: oklch(0.55 0.13 250);
    --accent-soft: color-mix(in srgb, var(--accent) 12%, var(--paper));
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 12px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--paper); color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  .card { border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); overflow: hidden; }
  .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--line); }
  .mark { width: 22px; height: 22px; border-radius: 6px; background: var(--ink); color: var(--paper); display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; flex: none; }
  .title { font-size: 13px; font-weight: 600; color: var(--ink); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { margin-left: auto; font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--soft); color: var(--ink-60); flex: none; }
  .badge.running { background: var(--accent-soft); color: var(--accent); }
  .badge.succeeded { background: color-mix(in srgb, var(--ok) 16%, var(--paper)); color: var(--ok); }
  .badge.failed { background: color-mix(in srgb, var(--err) 16%, var(--paper)); color: var(--err); }
  .body { padding: 12px; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
  .chips:empty { display: none; }
  .chips span { font-size: 11px; line-height: 18px; padding: 2px 9px; background: var(--soft); color: var(--ink-80); border-radius: 12px; overflow-wrap: anywhere; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr)); gap: 8px; }
  .grid.hero { grid-template-columns: minmax(0, 1fr); }
  .hero .thumb { aspect-ratio: auto; }
  .hero .thumb :is(img,video) { height: auto; max-height: 440px; object-fit: contain; }
  .hero .cap { display: none; }
  .shot { border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--soft); }
  .thumb { position: relative; aspect-ratio: 16 / 10; background: var(--soft); display: flex; align-items: center; justify-content: center; }
  .thumb img, .thumb video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .thumb .ph { font-size: 11px; color: var(--ink-40); padding: 6px; text-align: center; }
  .dot { position: absolute; top: 6px; left: 6px; width: 8px; height: 8px; border-radius: 999px; box-shadow: 0 0 0 2px var(--paper); }
  .dot.queued { background: var(--ink-40); }
  .dot.running { background: var(--accent); animation: pulse 1.1s ease-in-out infinite; }
  .dot.success { background: var(--ok); }
  .dot.error { background: var(--err); }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
  .cap { padding: 5px 7px; font-size: 11px; color: var(--ink-60); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .msg { margin: 0 0 10px; font-size: 12px; color: var(--ink-60); line-height: 1.5; }
  .empty { padding: 20px 12px; text-align: center; color: var(--ink-40); font-size: 12px; }
  .gate { padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--line)); border-radius: 10px; background: var(--accent-soft); margin: 0 0 10px; display: grid; gap: 8px; }
  .gate[hidden] { display: none; }
  .gate-head { font-size: 12px; font-weight: 600; color: var(--ink); }
  .gate-sum { font-size: 11px; color: var(--ink-60); line-height: 1.5; }
  .cand { font: inherit; text-align: left; display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); cursor: pointer; }
  .cand:hover { border-color: var(--accent); }
  .cand.sel { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--paper)); }
  .cand-t { font-size: 12px; font-weight: 600; color: var(--ink); }
  .cand-o { font-size: 11px; color: var(--ink-60); }
  .gate-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .gate-hint { font-size: 11px; color: var(--ink-40); }
  .foot { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--line); }
  .btn { font: inherit; font-size: 12px; cursor: pointer; border-radius: 8px; padding: 6px 12px; border: 1px solid var(--line); background: var(--paper); color: var(--ink-80); }
  .btn.primary { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .btn:hover { border-color: var(--accent); }
  .hint { margin-left: auto; font-size: 11px; color: var(--ink-40); }
</style>
</head>
<body>
<div class="card" id="root">
  <div class="head">
    <span class="mark">N</span>
    <span class="title" id="title">${title}</span>
    <span class="badge" id="badge">${label('等待中', 'Waiting')}</span>
  </div>
  <div class="body" id="bodyWrap">
  <div class="empty" id="empty">${label('等待 Nomi 传入生成或制作 Run…', 'Waiting for generation or production details from Nomi…')}</div>
    <div class="chips" id="chips"></div>
    <p class="msg" id="msg" hidden></p>
    <div class="gate" id="gate" hidden></div>
    <div class="grid" id="grid"></div>
  </div>
  <div class="foot" id="foot" hidden>
    <button class="btn primary" id="openBtn" type="button">${label('在 Nomi 打开', 'Open in Nomi')}</button>
    <span class="hint" id="hint"></span>
  </div>
</div>
<script>
(function () {
  "use strict";
  var labels = ${JSON.stringify(labels)};
  var STATUS_LABEL = ${JSON.stringify(statusLabels)};
  var SHOT_LABEL = ${JSON.stringify(shotLabels)};
  var GATE_HINT = ${JSON.stringify(gateHints)};
  var state = null;
  var rpcId = 0;
  var selectedKey = null;
  var decideInFlight = false;
  var decideFailed = false;
  var decideReqId = null;

  function post(msg) { try { window.parent.postMessage(msg, "*"); } catch (e) {} }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }
  function request(method, params) { rpcId += 1; post({ jsonrpc: "2.0", id: "view-" + rpcId, method: method, params: params || {} }); }

  function reportSize() {
    var h = document.getElementById("root").getBoundingClientRect().height;
    notify("ui/notifications/size-changed", { height: Math.ceil(h) });
  }

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); }

  function applyTheme(theme) {
    var el = document.documentElement;
    el.classList.remove("nomi-dark", "nomi-light");
    if (theme === "dark") el.classList.add("nomi-dark");
    else if (theme === "light") el.classList.add("nomi-light");
  }

  function render() {
    var title = document.getElementById("title");
    var badge = document.getElementById("badge");
    var empty = document.getElementById("empty");
    var grid = document.getElementById("grid");
    var msg = document.getElementById("msg");
    var foot = document.getElementById("foot");
    var hint = document.getElementById("hint");
    if (!state) { empty.hidden = false; grid.innerHTML = ""; foot.hidden = true; reportSize(); return; }
    empty.hidden = true;
    title.textContent = state.title || (state.kind === "production" ? labels.production : labels.title);
    var st = state.status || "unknown";
    badge.textContent = STATUS_LABEL[st] || st;
    badge.className = "badge " + st;
    if (state.gate) { badge.textContent = labels.waiting; badge.className = "badge running"; }
    if (state.message) { msg.hidden = false; msg.textContent = state.message; } else { msg.hidden = true; }
    renderGate();
    var shots = Array.isArray(state.shots) ? state.shots : [];
    document.getElementById("chips").innerHTML = (state.chips || []).map(function (chip) {
      return "<span>" + esc(chip) + "</span>";
    }).join("");
    grid.classList.toggle("hero", shots.length === 1);
    grid.innerHTML = shots.map(function (s) {
      var sst = s.status || "queued";
      var cap = (s.index != null ? labels.shot + " " + s.index + " · " : "") + (SHOT_LABEL[sst] || sst);
      var thumb = s.videoUrl
        ? '<video controls playsinline preload="metadata" src="' + esc(s.videoUrl) + '"' + (s.thumbnailUrl ? ' poster="' + esc(s.thumbnailUrl) + '"' : '') + '></video>'
        : s.thumbnailUrl
        ? '<img src="' + esc(s.thumbnailUrl) + '" alt="" onerror="this.style.display=&quot;none&quot;;this.nextElementSibling.style.display=&quot;block&quot;" /><span class="ph" style="display:none">' + labels.unavailable + '</span>'
        : '<span class="ph">' + (s.kind === "video" ? labels.video : labels.image) + "</span>";
      return '<div class="shot"><div class="thumb"><span class="dot ' + sst + '"></span>' + thumb + '</div><div class="cap">' + esc(cap) + "</div></div>";
    }).join("");
    grid.querySelectorAll("img,video").forEach(function (el) {
      el.addEventListener(el.tagName === "VIDEO" ? "loadedmetadata" : "load", reportSize, { once: true });
    });
    var canOpen = Boolean(state.deepLink);
    foot.hidden = !canOpen && !state.projectName;
    hint.textContent = state.projectName ? labels.project + state.projectName : "";
    document.getElementById("openBtn").style.display = canOpen ? "" : "none";
    reportSize();
  }

  function renderGate() {
    var wrap = document.getElementById("gate");
    if (!state || !state.gate) { wrap.hidden = true; wrap.innerHTML = ""; selectedKey = null; decideFailed = false; return; }
    var g = state.gate;
    var cands = Array.isArray(g.candidates) ? g.candidates : [];
    if (selectedKey === null && cands.length) selectedKey = cands[0].key;
    var canDecide = (g.kind === "direction" || g.kind === "sample") && state.projectId && state.runId;
    var html = '<div class="gate-head">' + esc(g.title || labels.waiting) + "</div>";
    if (g.summary) html += '<div class="gate-sum">' + esc(g.summary) + "</div>";
    html += cands.map(function (c) {
      var sel = c.key === selectedKey;
      return '<button type="button" class="cand' + (sel ? " sel" : "") + '" data-key="' + esc(c.key) + '" aria-pressed="' + (sel ? "true" : "false") + '">'
        + '<span class="cand-t">' + esc(c.title) + "</span>"
        + (c.oneLiner ? '<span class="cand-o">' + esc(c.oneLiner) + "</span>" : "")
        + "</button>";
    }).join("");
    // Always explain where to approve spending or export, even when the gate has a summary.
    var hintText = decideFailed
      ? labels.unsupported
      : (canDecide && g.summary ? "" : (GATE_HINT[g.kind] || GATE_HINT.stage));
    html += '<div class="gate-foot">'
      + (canDecide ? '<button type="button" class="btn primary" id="decideBtn"' + (decideInFlight ? " disabled" : "") + ">"
          + (decideInFlight ? labels.submitting : g.kind === "sample" ? labels.batch : labels.approve) + "</button>" : "")
      + (hintText ? '<span class="gate-hint">' + esc(hintText) + "</span>" : "") + "</div>";
    wrap.innerHTML = html;
    wrap.hidden = false;
    Array.prototype.forEach.call(wrap.querySelectorAll(".cand"), function (el) {
      el.addEventListener("click", function () { selectedKey = el.getAttribute("data-key"); renderGate(); });
    });
    var decideBtn = document.getElementById("decideBtn");
    if (decideBtn) decideBtn.addEventListener("click", decideGate);
    reportSize();
  }

  // Reuse only the handle supplied with the host's matching tool input. Never put it in the rendered Run.
  var toolInput;
  function decideGate() {
    if (!state || !state.gate || decideInFlight) return;
    var g = state.gate;
    var args = { projectId: state.projectId, runId: state.runId, action: "decide", gateId: g.gateId, decision: "approved" };
    if (!toolInput || toolInput.projectId !== state.projectId || !toolInput.leaseHandle) {
      decideFailed = true; renderGate(); return;
    }
    args.leaseHandle = toolInput.leaseHandle;
    if (g.kind === "direction" && selectedKey) args.choiceKey = selectedKey;
    decideInFlight = true;
    decideFailed = false;
    rpcId += 1;
    decideReqId = "view-" + rpcId;
    post({ jsonrpc: "2.0", id: decideReqId, method: "tools/call", params: { name: "nomi_run_gate", arguments: args } });
    renderGate();
    // Hosts without tools/call support may never reply. Restore the button after eight seconds.
    setTimeout(function () { if (decideInFlight) { decideInFlight = false; decideFailed = true; renderGate(); } }, 8000);
  }

  function ingest(sc) {
    if (sc && typeof sc === "object") {
      var draft = sc.nomiRun || (sc.structuredContent && sc.structuredContent.nomiRun);
      if (draft) { state = draft; render(); }
    }
  }

  window.addEventListener("message", function (ev) {
    var m = ev && ev.data;
    if (!m || typeof m !== "object") return;
    // Hide the gate after approval until the host sends the updated run.
    if (m.id && m.id === decideReqId && m.method === undefined) {
      decideInFlight = false;
      decideReqId = null;
      if (m.error || (m.result && m.result.isError)) { decideFailed = true; }
      else if (state) { state.gate = undefined; state.message = labels.submitted; }
      render();
      return;
    }
    switch (m.method) {
      case "ui/notifications/tool-input":
        toolInput = m.params && (m.params.arguments || m.params);
        ingest(m.params);
        break;
      case "ui/notifications/tool-result":
        ingest(m.params && (m.params.structuredContent || m.params));
        break;
      case "ui/notifications/host-context-changed":
        if (m.params && m.params.theme) applyTheme(m.params.theme);
        break;
      default:
        break;
    }
  });

  document.getElementById("openBtn").addEventListener("click", function () {
    if (state && state.deepLink) request("ui/open-link", { url: state.deepLink });
  });

  // ChatGPT supplies structured content through window.openai and openai:set_globals.
  try { if (window.openai && window.openai.toolOutput) ingest(window.openai.toolOutput); } catch (e) {}
  window.addEventListener("openai:set_globals", function (ev) {
    var o = ev && ev.detail && ev.detail.globals && ev.detail.globals.toolOutput;
    if (o) ingest(o);
  }, { passive: true });

  request("ui/initialize", { appInfo: { name: "nomi-live-draft", version: "1.0.0" } });
  notify("ui/notifications/initialized", {});
  render();
  window.addEventListener("resize", reportSize);
})();
</script>
</body>
</html>`
}

export const NOMI_LIVE_DRAFT_WIDGET_HTML = liveDraftWidgetHtml('zh-CN')

type WidgetContent = Readonly<{ name: string; description: string; text: string }>

/**
 * Nomi 的静态 MCP Apps 资源目录：内容写死在包里，Nomi 没开也答得出。被动发现核（mcpPassiveDiscovery.ts）从这一份
 * 派生 resources/list 里的条目、被动帧判定用的 URI 集合和 resources/read 的回答；加一个静态面板只改这里。
 */
export const MCP_APP_STATIC_RESOURCES: ReadonlyArray<Readonly<{
  uri: string
  mimeType: string
  localized: Record<ResultLocale, WidgetContent>
}>> = [{
  uri: NOMI_LIVE_DRAFT_UI_URI,
  mimeType: MCP_APP_MIME_TYPE,
  localized: {
    'zh-CN': {
      name: 'Nomi 活生成面板',
      description: '在支持 MCP Apps 的宿主里内嵌显示 Nomi 生成或制作 Run 的状态与安全预览。',
      text: NOMI_LIVE_DRAFT_WIDGET_HTML,
    },
    en: {
      name: 'Nomi Live Draft',
      description: 'Show the status and safe previews of Nomi generation tasks and production runs in hosts that support MCP Apps.',
      text: liveDraftWidgetHtml('en'),
    },
  },
}]
