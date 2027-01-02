import React from 'react'
import { BUILTIN_VOICE_SUCCESSORS } from '../../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'

/** Each shipped asset is named with the exact ID after speaker://. Vite includes existing files only. */
function bundledVoiceSamples(): Record<string, string> {
  try {
    return import.meta.glob('./voiceSamples/*.{mp3,wav,ogg,m4a}', { eager: true, query: '?url', import: 'default' })
  } catch {
    // The product-page browser test bundles with esbuild, not Vite. It supplies independent fixtures through context.
    return {}
  }
}

const shippedIds = new Set(Object.values(BUILTIN_VOICE_SUCCESSORS).map(voice => voice.presetVoice))
const bundledSamples = new Map(Object.entries(bundledVoiceSamples()).map(([path, url]) => {
  const filename = path.split('/').at(-1)!
  return ['speaker://' + filename.replace(/\.[^.]+$/, ''), url]
}))

export function bundledVoiceSample(raw: string): string | undefined {
  return shippedIds.has(raw) ? bundledSamples.get(raw) : undefined
}

/** The browser fixture can provide its own local audio, without pretending it is a shipped voice. */
export const VoicePreviewSampleContext = React.createContext(bundledVoiceSample)

type Status = { playing?: string; failed?: string }
type ActivePreview = { raw: string; audio: HTMLAudioElement; stop: () => void }

// There is one audible preview even when the workbench contains several open voice controls.
let currentPreview: ActivePreview | undefined

export function useVoicePreview() {
  const [status, setStatus] = React.useState<Status>({})
  const active = React.useRef<ActivePreview | undefined>(undefined)

  const release = React.useCallback(() => {
    const old = active.current
    if (!old) return
    active.current = undefined
    if (currentPreview === old) currentPreview = undefined
    old.audio.pause()
    old.audio.removeAttribute('src')
    old.audio.load()
  }, [])

  const stop = React.useCallback(() => {
    release()
    setStatus({})
  }, [release])

  React.useLayoutEffect(() => release, [release])

  function toggle(raw: string, url: string) {
    if (active.current?.raw === raw) {
      stop()
      return
    }
    currentPreview?.stop()
    try {
      const audio = new Audio(url)
      const preview: ActivePreview = { raw, audio, stop }
      active.current = currentPreview = preview
      const finish = (failed: boolean) => {
        if (active.current !== preview) return
        release()
        setStatus(failed ? { failed: raw } : {})
      }
      audio.addEventListener('ended', () => finish(false), { once: true })
      audio.addEventListener('error', () => finish(true), { once: true })
      setStatus({ playing: raw })
      void audio.play().catch(() => finish(true))
    } catch {
      release()
      setStatus({ failed: raw })
    }
  }

  return { ...status, toggle, stop }
}
