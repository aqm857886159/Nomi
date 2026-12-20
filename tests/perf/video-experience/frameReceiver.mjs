import { require as load } from 'tsx/cjs/api'

const { previewResultSchema } = load('../../../electron/shared/agentCapabilities/timelineRead.ts', import.meta.url)

// M2-B's receiving process is long-lived, like the caller of the read-frame API.
// Only acknowledge a complete image that has crossed IPC and passed the real schema.
process.on('message', message => {
  const start = performance.now()
  const valid = previewResultSchema.safeParse(message).success
  process.send({ valid, validationMs: performance.now() - start })
})
process.send({ ready: true })
