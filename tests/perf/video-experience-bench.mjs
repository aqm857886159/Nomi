#!/usr/bin/env node
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { isSystemNoisy, probeCapabilities, probeMachineMetadata } from './video-experience/capabilities.mjs'
import { buildEnvelope, writeJsonAtomic } from './video-experience/evidenceSchema.mjs'
import { verifyFixture, withTempDir } from './video-experience/fixtures.mjs'

const string = { type: 'string' }, flag = { type: 'boolean' }
const shared = { ffmpeg: string, ffprobe: string, out: string }
const options = { ...shared, measurement: string, variant: string, runs: string, compare: flag,
  'compare-variants': flag, 'skip-hw': flag, platform: string }

export function parseBench(args) {
  const { values: v } = parseArgs({ options, args })
  const runs = Number(v.runs ?? 5)
  if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('invalid_runs')
  const id = v.measurement
  if (!['M1', 'M2-A', 'M2-B', 'M2-C', 'M3'].includes(id)) throw new Error('invalid_measurement')
  const measurement = id.startsWith('M2') ? 'M2' : id
  const variant = id === 'M1' ? (v.compare ? 'both' : v.variant ?? 'proto-xfade-veryfast') : id
  if (id === 'M1' ? !['baseline-blend', 'proto-xfade-veryfast', 'both', 'proto-hw'].includes(variant)
    : v.variant !== undefined && v.variant !== id) throw new Error('invalid_variant')
  if (v.platform && v.platform !== process.platform) throw new Error('wrong_platform')
  if (v['skip-hw'] && variant === 'proto-hw') throw new Error('conflicting_hardware_options')
  return { ...v, measurement, variant, runs, compareVariants: v['compare-variants'] || v.compare, skipHw: v['skip-hw'] }
}

export function parseAcceptance(args) {
  const { values } = parseArgs({ args, options: { ...shared, 'with-mcp': flag, 'assert-w1e-fixed': flag } })
  return { ...values, measurement: 'acceptance', variant: values['assert-w1e-fixed'] ? 'fixed' : 'baseline', runs: 1 }
}

async function dispatch(ctx) {
  switch (ctx.measurement) {
    case 'M1': return (await import('./video-experience/exportM1.mjs')).runM1(ctx)
    case 'M2': return (await import('./video-experience/frameM2.mjs')).runM2(ctx)
    case 'M3': return (await import('./video-experience/webcodecsM3.mjs')).runM3(ctx)
    default: throw new Error('invalid_measurement')
  }
}

// The only receipt writer. Never serialize command paths, the environment or arbitrary exception messages.
export async function runInstrument(config, execute = dispatch, externalSignal) {
  const { measurement, variant, runs, out } = config
  const controller = new AbortController()
  const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal
  const stop = () => controller.abort()
  const terminate = () => controller.abort(new Error('sigterm'))
  process.on('SIGINT', stop)
  process.on('SIGTERM', terminate)
  const evidence = { samples: [] }
  const metadata = { ffmpegVersion: null, ffmpegSha256: null, ffprobeVersion: null, ffprobeSha256: null }
  let stage = 'identity'
  try {
    Object.assign(metadata, probeMachineMetadata())
    const timed = measurement !== 'acceptance'
    let noisy = timed && isSystemNoisy()
    let result
    try {
      stage = 'capabilities'
      const tools = await probeCapabilities({ ...config, signal })
      Object.assign(metadata, tools.metadata)
      evidence.toolchain = tools.metadata
      if (tools.exitCode) {
        result = { status: tools.status, failure: { code: tools.code, nextStep: tools.nextStep } }
      } else {
        stage = 'fixture'
        evidence.fixtureSha256 = await verifyFixture(tools.ffprobe, signal)
        stage = 'measurement'
        result = await withTempDir(dir => execute({ ...config, ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe,
          signal, dir, evidence, stage: value => { stage = value } }))
        signal.throwIfAborted()
        noisy ||= timed && isSystemNoisy()
        if (probeMachineMetadata().head !== metadata.head) {
          result = { status: 'stale_mismatch', failure: { code: 'head_changed' } }
        } else if (noisy && (!result.status || result.status === 'passed')) {
          result = { status: 'failed', failure: { code: 'noisy_machine' } }
        }
      }
    } catch (error) {
      const cancelled = signal.aborted
      const code = cancelled ? 'interrupted' : error.name === 'TimeoutError' ? 'timeout' :
        /^[a-z][a-z0-9_]{1,62}$/.test(error.message) ? error.message : 'execution_failed'
      result = { status: cancelled ? 'cancelled' : error.status ?? 'failed', failure: { code, stage }, exitCode: error.exitCode }
    }
    if (measurement === 'M3' && result.status && result.status !== 'passed') evidence.eligible_for_separate_step5_proposal = false
    const payload = buildEnvelope({ metadata, measurement, variant, runs, evidence, noisy, ...result })
    if (out) writeJsonAtomic(path.resolve(out), payload)
    else console.log(JSON.stringify(payload))
    const exitCode = signal.aborted ? (signal.reason?.message === 'sigterm' ? 143 : 130) :
      result.exitCode ?? (payload.status === 'passed' ? 0 : payload.status === 'capability_unavailable' ? 2 : 1)
    return { payload, exitCode }
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', terminate)
  }
}

export async function cli(parse, execute) {
  let config
  try {
    config = parse(process.argv.slice(2))
    const { payload, exitCode } = await runInstrument(config, execute)
    process.exitCode = exitCode
    if (exitCode) console.error(`[${payload.measurement}] ${payload.failure.code}`)
  } catch (error) {
    console.error(config ? 'Unable to validate or write the measurement receipt.' :
      `Invalid video instrument arguments (${error.code ?? 'usage'}).`)
    process.exitCode = config ? 1 : 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await cli(parseBench)
