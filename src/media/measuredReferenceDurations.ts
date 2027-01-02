// 同一份参考在两处记的时长对不上时，把原件量一遍、以量到的为准（不花钱）。只记在这次会话里，不写盘。
// 量不出来不记：那一次照旧说「时长记录不一致」，下次再量。
import { readAudioDurationSeconds } from './audioDurationProbe'
import { readVideoDurationSeconds } from './videoDurationProbe'

export type DisputedDuration = Readonly<{ address: string; kind: 'video_ref' | 'audio_ref' }>

const measured = new Map<string, number>()
const pending = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let version = 0

export const measuredDuration = (address: string): number | undefined => measured.get(address)

/** 量一遍（同一个地址正在量就一起等）。量到了才通知约价重算。 */
export function measureDuration({ address, kind }: DisputedDuration): Promise<void> {
  if (measured.has(address)) return Promise.resolve()
  let run = pending.get(address)
  if (!run) {
    run = (kind === 'video_ref' ? readVideoDurationSeconds : readAudioDurationSeconds)(address).then((seconds) => {
      pending.delete(address)
      if (!seconds) return
      measured.set(address, seconds)
      version += 1
      listeners.forEach((listener) => listener())
    })
    pending.set(address, run)
  }
  return run
}

export function subscribeMeasuredDurations(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const measuredDurationsVersion = (): number => version
