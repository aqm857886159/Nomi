import { clampMediaVolume, shouldWriteMediaVolume, syncMediaElementAudio } from './previewMediaSync'

export type PreviewStageRole = 'visible' | 'standby'

export type PreviewAudioDiagnostics = Readonly<{
  contextCount: 0 | 1
  activeSourceNodes: number
  state: AudioContextState | 'unavailable'
}>

declare global {
  interface Window {
    __nomiPreviewAudioDiagnostics?: () => PreviewAudioDiagnostics
    webkitAudioContext?: typeof AudioContext
  }
}

type Attachment = {
  sourceNode: MediaElementAudioSourceNode
  gainNode: GainNode
  lastGain: number
}

let sharedAudioContext: AudioContext | null = null
// The source belongs to the element for its lifetime, even between connections.
let sourceNodeByElement = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
const activeAttachments = new Map<HTMLMediaElement, Attachment>()

function detach(media: HTMLMediaElement, attachment: Attachment): void {
  if (activeAttachments.get(media) !== attachment) return
  activeAttachments.delete(media)
  try { attachment.sourceNode.disconnect() } catch { /* already disconnected */ }
  try { attachment.gainNode.disconnect() } catch { /* already disconnected */ }
}

function detachAll(): void {
  for (const [media, attachment] of activeAttachments) detach(media, attachment)
}

function ensureAudioContext(): AudioContext | null {
  if (sharedAudioContext && sharedAudioContext.state !== 'closed') return sharedAudioContext
  if (typeof window === 'undefined') return null
  const AudioContextConstructor = window.AudioContext ?? window.webkitAudioContext
  if (!AudioContextConstructor) return null
  let ctx: AudioContext
  try {
    ctx = new AudioContextConstructor()
  } catch {
    return null
  }
  if (sharedAudioContext) detachAll()
  sharedAudioContext = ctx
  return ctx
}

// 可见媒体只用增益节点调音，待命元素在进入音频图前也必须静音。
function syncGraphInput(media: HTMLMediaElement, stageRole: PreviewStageRole): void {
  const standby = stageRole === 'standby'
  syncMediaElementAudio(media, standby ? 0 : 1, standby)
}

export function attachPreviewMediaAudio(
  media: HTMLMediaElement,
  stageRole: PreviewStageRole = 'visible',
): { media: HTMLMediaElement; detach: () => void } | null {
  const ctx = ensureAudioContext()
  if (!ctx) return null
  let sourceNode = sourceNodeByElement.get(media)
  // A source from a closed context cannot be moved into a new audio graph.
  if (sourceNode?.context && sourceNode.context !== ctx) return null
  syncGraphInput(media, stageRole)
  let attachment = activeAttachments.get(media)
  if (!attachment) {
    if (!sourceNode) {
      sourceNode = ctx.createMediaElementSource(media)
      sourceNodeByElement.set(media, sourceNode)
    }
    const gainNode = ctx.createGain()
    sourceNode.connect(gainNode)
    gainNode.connect(ctx.destination)
    attachment = { sourceNode, gainNode, lastGain: gainNode.gain.value }
    activeAttachments.set(media, attachment)
  }
  return { media, detach: () => detach(media, attachment) }
}

export function syncPreviewMediaAudioOutput(
  media: HTMLMediaElement,
  nextVolume: number,
  muted: boolean,
  stageRole: PreviewStageRole = 'visible',
): boolean {
  const targetGain = muted ? 0 : clampMediaVolume(nextVolume)
  const attachment = activeAttachments.get(media)
  if (!attachment) return syncMediaElementAudio(media, targetGain, muted)

  syncGraphInput(media, stageRole)
  if (!shouldWriteMediaVolume(attachment.lastGain, targetGain)) return false
  attachment.gainNode.gain.value = targetGain
  attachment.lastGain = targetGain
  return true
}

export function suspendPreviewAudioOutput(): Promise<void> {
  const ctx = sharedAudioContext
  if (!ctx || ctx.state === 'suspended' || ctx.state === 'closed') return Promise.resolve()
  return ctx.suspend().catch(() => undefined)
}

export function resumePreviewAudioOutput(options?: { createIfMissing?: boolean }): Promise<void> {
  const ctx = options?.createIfMissing === false ? sharedAudioContext : ensureAudioContext()
  if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return Promise.resolve()
  return ctx.resume().catch(() => undefined)
}

export function getPreviewAudioDiagnostics(): PreviewAudioDiagnostics {
  return Object.freeze({
    contextCount: sharedAudioContext && sharedAudioContext.state !== 'closed' ? 1 : 0,
    activeSourceNodes: activeAttachments.size,
    state: sharedAudioContext ? sharedAudioContext.state : 'unavailable',
  })
}

if (typeof window !== 'undefined') window.__nomiPreviewAudioDiagnostics = getPreviewAudioDiagnostics

/** @internal 只给测试用 */
export function resetPreviewAudioOutputForTests(): void {
  detachAll()
  sourceNodeByElement = new WeakMap()
  if (sharedAudioContext && sharedAudioContext.state !== 'closed') void sharedAudioContext.close?.().catch(() => undefined)
  sharedAudioContext = null
}
