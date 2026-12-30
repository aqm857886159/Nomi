import { describe, expect, it } from 'vitest'
import { IN_APP_TIMELINE_OPERATIONS } from '../../../../electron/shared/timeline/timelineOperations'
import { TIMELINE_TOOLS, type TimelineToolName } from '../../../../electron/shared/timeline/timelineTools'
import type { TimelineOperation } from '../kernel/timelineKernel'

type TimelineOperationKind = TimelineOperation['kind'] | 'place-voiceovers' | 'replace-clip-audio'

type TimelineOperationCoverage =
  | readonly [TimelineToolName, ...TimelineToolName[]]
  | Readonly<{ omit: string }>

/**
 * 每一条内核时间轴操作都必须在这里表态：由哪些应用内编辑工具暴露给助手，或写明为什么不暴露。
 * 以后内核新增一条操作但没配工具、也没登记不暴露理由，编译（tsc）直接报错，挡在合入前。
 */
const TIMELINE_OPERATION_TOOL_COVERAGE: Readonly<Record<TimelineOperationKind, TimelineOperationCoverage>> = {
  place: ['add_clips', 'insert_clips'],
  replace: ['swap_clip_media'],
  move: ['move_clips'],
  remove: ['remove_clips'],
  split: ['split_clips'],
  trim: ['set_clip_properties'],
  transition: ['set_transitions'],
  text: ['add_texts', 'update_texts'],
  'clip-audio': ['set_clip_properties'],
  'clip-framing': ['set_clip_properties'],
  aspect: ['set_aspect_ratio'],
  'place-voiceovers': ['add_voiceovers'],
  'replace-clip-audio': ['replace_clip_audio'],
  'spoken-captions': {
    omit: 'UI auto-captions transcription action from speech audio; assistant reads transcripts via read_transcript/find_transcript and adds or edits captions via add_texts and update_texts.',
  },
  'source-window': {
    omit: 'External MCP legacy op; in-app assistant adjusts source offset via swap_clip_media and length via set_clip_properties.',
  },
  ripple: {
    omit: 'External MCP legacy op; in-app assistant closes or opens gaps via ripple:true on remove_clips and set_clip_properties.',
  },
  'aspect-away': {
    omit: 'UI-only removal of an aspect ratio tab from the preview control bar; assistant switches or adds aspect ratios via set_aspect_ratio.',
  },
  'caption-look': {
    omit: 'UI toolbar batch caption styling shortcut; assistant updates one or many captions via update_texts items[].',
  },
  duplicate: {
    omit: 'UI shortcut/context-menu duplicate; assistant places or adds clips and texts directly via add_clips, insert_clips, or add_texts.',
  },
  paste: {
    omit: 'UI clipboard paste carrying transient in-memory TimelineClipboard; not addressable across model turns.',
  },
  'close-gap': {
    omit: 'UI gap-click shortcut; assistant closes gaps via move_clips or ripple:true on remove_clips and set_clip_properties.',
  },
  shift: {
    omit: 'UI multi-select drag gesture; assistant moves clips via move_clips.',
  },
  'mute-track': {
    omit: 'UI track-header toggle; model face intentionally hides track IDs and mutes clips via set_clip_properties.',
  },
}

describe('TIMELINE_OPERATION_TOOL_COVERAGE', () => {
  it('agrees with TIMELINE_OPERATIONS and TIMELINE_TOOLS with zero drift or empty omit rationale', () => {
    const exposedTools = new Set<TimelineToolName>()
    for (const [kind, entry] of Object.entries(TIMELINE_OPERATION_TOOL_COVERAGE)) {
      const spec = (IN_APP_TIMELINE_OPERATIONS as Record<string, { tools: readonly string[] } | undefined>)[kind]
      if ('omit' in entry) {
        expect(entry.omit.trim().length, `${kind} omission rationale must be non-empty`).toBeGreaterThanOrEqual(10)
        expect(spec?.tools ?? [], `${kind} is marked omit but still lists tools in IN_APP_TIMELINE_OPERATIONS`).toEqual([])
      } else {
        expect(spec, `${kind} declared as exposed in TIMELINE_OPERATION_TOOL_COVERAGE must exist in IN_APP_TIMELINE_OPERATIONS`).toBeDefined()
        expect([...entry].sort(), `${kind} tool list must match IN_APP_TIMELINE_OPERATIONS.${kind}.tools`).toEqual([...(spec?.tools ?? [])].sort())
        for (const tool of entry) {
          expect(TIMELINE_TOOLS[tool], `${tool} must exist in TIMELINE_TOOLS`).toBeDefined()
          exposedTools.add(tool)
        }
      }
    }
    expect([...exposedTools].sort()).toEqual(Object.keys(TIMELINE_TOOLS).sort())
  })
})
