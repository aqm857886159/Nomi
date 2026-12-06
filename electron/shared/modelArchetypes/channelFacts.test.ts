import { describe, expect, it } from 'vitest'
import { getArchetypeById } from './builtInCatalog'
import { projectChannelFacts, resolveModelArchetype } from './index'
import type { ModelArchetype } from './types'

const profile = (id: string) => getArchetypeById(id)!

describe('projectChannelFacts', () => {
  it.each(['apimart', 'apimart--main', 'apimart:main'])('projects the output of named quality tiers on %s', (vendor) => {
    const facts = projectChannelFacts(profile('kling-3.0'), vendor)
    expect(facts.resolutions).toEqual(['720p', '1080p', '4K'])
    expect(facts.maxResolution).toBe('4K')
    expect(facts.hasAudio).toBe(true)
  })

  it('distinguishes fixed output, selectable durations and ranges', () => {
    const veo = profile('veo-3.1')
    expect(projectChannelFacts(veo, 'apimart')).toMatchObject({
      fixedOutput: { durationSeconds: 8 }, durationSeconds: { options: ['8'] }, maxDurationSeconds: 8,
    })
    expect(projectChannelFacts(veo, 'runway')).toMatchObject({
      fixedOutput: undefined, durationSeconds: { options: ['4', '6', '8'] }, maxDurationSeconds: 8,
    })
    expect(projectChannelFacts(profile('seedance-2.5-apimart'), 'apimart')).toMatchObject({
      fixedOutput: undefined, maxDurationSeconds: 30,
    })
  })

  it('reprojects a resolved Runway row from its base for another channel', () => {
    const row = resolveModelArchetype({ modelKey: 'veo3.1', vendorKey: 'runway' }, { variant: { variantId: 'fast', modelId: undefined } })!
    expect(projectChannelFacts(row, 'runway').specialized).toBe(row)
    expect(projectChannelFacts(row, 'apimart')).toMatchObject({ maxResolution: '4K', durationSeconds: { options: ['8'] } })
  })

  it.each(['audio', 'sound', 'generate_audio', 'generateAudio'])('only counts a boolean %s output control on video', (key) => {
    const base = profile('veo-3.1')
    const model: ModelArchetype = { ...base, modes: [{ ...base.modes[0]!, vendorParams: undefined,
      slots: [{ kind: 'audio_ref', min: 0, max: 2, label: 'Audio input' }],
      params: [{ key, type: 'boolean', label: 'Output sound', options: [] }],
    }] }
    expect(projectChannelFacts(model).hasAudio).toBe(true)
    expect(projectChannelFacts({ ...model, kind: 'image' }).hasAudio).toBe(false)
    const inputsOnly = { ...model, modes: model.modes.map(mode => ({ ...mode, params: [] })) }
    expect(projectChannelFacts(inputsOnly)).toMatchObject({ hasAudio: false, maxReferencesBySlotKind: { audio_ref: 2 } })
    expect(projectChannelFacts(profile('minimax-h3-apimart'), 'apimart')).toMatchObject({ fixedOutput: { audioTrack: true }, hasAudio: true })
  })

  it('collects ratios from a size control without listing them as resolutions', () => {
    const facts = projectChannelFacts(profile('gpt-image-2.6-flare'), 'kie')
    expect(facts.aspectRatios).toContain('16:9')
    expect(facts.resolutions).not.toContain('16:9')
  })
})
