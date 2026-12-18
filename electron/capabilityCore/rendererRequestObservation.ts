import { AsyncLocalStorage } from 'node:async_hooks'

// Capture the observer at dispatch. A reply runs in the IPC listener's async context.
export const rendererRequestObservation = new AsyncLocalStorage<(durationMs: number, result: unknown) => void>()

export function captureRendererObserver() {
  const observe = rendererRequestObservation.getStore()
  if (!observe) return
  return () => {
    const sent = performance.now()
    return (result: unknown) => observe(performance.now() - sent, result)
  }
}
