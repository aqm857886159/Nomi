import equal from 'fast-deep-equal'
import type { zhTimelineEditor } from '../../../i18n/locales/timelineEditor'
import type { zhTimelinePreview } from '../../../i18n/locales/timelinePreview'
import { cleanFraming, type ClipFramings } from '../clipFraming'
import type { Item } from '../kernel/timelineFollow'
import type { Span } from '../kernel/timelineGeometry'
import { shownItem } from '../kernel/timelineShown'
import { timelineSeconds, timelineTimecodePrecise } from '../timelineTimecode'
import { DEFAULT_TIMELINE_PROFILE } from '../timelineMath'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timelineTypes'
import { isClip, lengthOf, type TimelineChange } from './timelineChanges'
import type { Miss } from './timelineReceipt'

export type PlanTranslate = (key: string, values?: Record<string, unknown>) => string

/** 词典里 agentPlan 下的一句，写错名字过不了类型检查。单复数两份算一句。 */
type Sentence = keyof typeof zhTimelineEditor.agentPlan extends infer Key ? Key extends `${infer Base}_${'one' | 'other'}` ? Base : Key : never

/** 画面和声音片段补齐默认值以后的样子。 */
type ShownClip = Extract<ReturnType<typeof shownItem>, { framings: ClipFramings }>
type Change<K extends TimelineChange['kind']> = Extract<TimelineChange, { kind: K }>

const percent = (value: number) => Math.round(value * 10000) / 100 + '%'

/** 除了位置、长短、取景、声音，还换了别的 = 换了一份素材。图片的 frameCount 就是它的长短。 */
function sameSource(was: TimelineClip, now: TimelineClip): boolean {
  const { id, startFrame, endFrame, offsetStartFrame, offsetEndFrame, frameCount, framings, audio } = was
  const keep = { id, startFrame, endFrame, offsetStartFrame, offsetEndFrame, framings, audio, ...(was.type === 'image' && now.type === 'image' ? { frameCount } : {}) }
  return equal(shownItem({ ...now, ...keep }), shownItem(was))
}

/** 头上、尾上各短了几帧（负数是变长）。素材换了或是图片，看不出从哪头裁的：起点动了、终点没动才算头。 */
function trimmed(was: TimelineClip, now: TimelineClip): Record<Extract<Miss, { kind: 'length' }>['edge'], number> {
  if (was.type !== 'image' && sameSource(was, now)) return { left: now.offsetStartFrame - was.offsetStartFrame, right: now.offsetEndFrame - was.offsetEndFrame }
  const shorter = lengthOf(was) - lengthOf(now)
  return was.endFrame === now.endFrame ? { left: shorter, right: 0 } : { left: 0, right: shorter }
}

/**
 * 聊天回执里那几句，说给人看，不出帧数和编号。只念改动名单和「没照要求」那几处，不看操作：
 * 名单上没有的不说，说出来的位置、秒数、段数都是时间轴上现在的。
 */
export function timelinePlanLines(changes: readonly TimelineChange[], misses: readonly Miss[], { fps, aspects = DEFAULT_TIMELINE_PROFILE.aspects }: Pick<TimelineState, 'fps' | 'aspects'>, t: PlanTranslate, clipLabel?: (clip: TimelineClip) => string): string[] {
  const say = (suffix: Sentence, values?: Record<string, unknown>) => t(`timelineEditor.agentPlan.${suffix}`, values)
  const seconds = (frames: number) => timelineSeconds(frames, fps)
  const time = (frame: number) => timelineTimecodePrecise(frame, fps)
  const span = ({ startFrame, endFrame }: Span) => say('textTime', { start: time(startFrame), end: time(endFrame) })

  // 叫它原来的名字；没名字的不拿编号顶。切开过的说是第几段。
  const known = new Map(changes.flatMap((change): [string, Item][] => 'was' in change && change.kind !== 'seam' ? [[change.was.id, change.was]] : []))
  const partOf = new Map(changes.flatMap((change) => change.kind === 'cut' ? change.pieces.map((piece, index): [string, number] => [piece.id, index + 1]) : []))
  const clipText = (clip: TimelineClip): string => (clipLabel ? clipLabel(clip) : clip.label).trim()
  const wholeName = (item: Item): string => {
    const old = known.get(item.id) ?? item
    return (isClip(old) ? clipText(old) : old.text) || say('untitled')
  }
  const nameOf = (item: Item): string => partOf.has(item.id) ? say('part', { clip: wholeName(item), number: partOf.get(item.id) }) : wholeName(item)
  const names = (items: readonly Item[]) => items.map((item) => say('named', { clip: nameOf(item) })).join('')
  const followed = (line: string, follow: TimelineChange['follow']) => follow ? say(follow === 'closed' ? 'thenClose' : 'thenOpen', { change: line }) : line

  /** 换到了哪一行，接在挪、放那一句后面。 */
  const onRow = (line: string, sound: boolean, layer: number | undefined): string => layer === undefined ? line
    : sound ? say('rowSound', { change: line, number: layer + 1 }) : say(layer === 0 ? 'rowMain' : layer > 0 ? 'rowOver' : 'rowUnder', { change: line })

  const missed = new Map(misses.map((miss) => [`${miss.item.id} ${miss.kind}`, miss]))
  const missLine = (miss: Miss): string => {
    const [clip, why] = [nameOf(miss.item), say(`why_${miss.why}`, { clips: names(miss.holders) })]
    if (miss.kind === 'place') return say('missPlace', { clip, landed: span(miss.item), asked: span(miss.asked), why })
    return say(miss.asked > 0 ? 'missLonger' : 'missShorter', { clip, got: seconds(miss.got), asked: seconds(miss.asked), why })
  }
  /** 这一处没照要求：在它自己那几句里说一次，后面不再说。 */
  const takeMiss = (item: Item, kind: Miss['kind']): Miss | undefined => {
    const miss = missed.get(`${item.id} ${kind}`)
    missed.delete(`${item.id} ${kind}`)
    return miss
  }

  const layout = (was: TimelineTextClip, now: TimelineTextClip): string[] => {
    const [old, current] = [shownItem(was), shownItem(now)] as [Required<TimelineTextClip>, Required<TimelineTextClip>]
    const changed = (key: 'position' | 'scale' | 'fontFamily') => !equal(old[key], current[key]) && !equal(was[key], now[key])
    const font: `timelinePreview.textStyle.fonts.${keyof typeof zhTimelinePreview.textStyle.fonts}` = `timelinePreview.textStyle.fonts.${current.fontFamily as keyof typeof zhTimelinePreview.textStyle.fonts}`
    return [
      ...(changed('position') ? [say('position', { x: percent(current.position.x), y: percent(current.position.y) })] : []),
      ...(changed('scale') ? [say('scale', { scale: percent(current.scale) })] : []),
      ...(changed('fontFamily') ? [t(font)] : []),
      ...(!equal(was.look, now.look) ? [say('captionAppearance')] : []),
    ]
  }

  const textEdited = ({ was, now, asked }: Change<'edited' | 'moved'> & { was: TimelineTextClip; now: TimelineTextClip }): string[] => {
    const miss = takeMiss(now, 'place')
    const retimed = !miss && (now.startFrame !== was.startFrame || now.endFrame !== was.endFrame) && (asked?.moved || lengthOf(now) !== lengthOf(was))
    const parts = [
      ...(now.text !== was.text ? [say('textWords', { text: now.text })] : []),
      ...(now.style !== was.style ? [say(`textStyle_${now.style}`)] : []),
      ...(retimed ? [span(now)] : []),
      ...layout(was, now),
    ]
    return [...(parts.length > 0 ? [say('textEdit', { clip: nameOf(now), changes: parts.join(' · ') })] : []), ...(miss ? [missLine(miss)] : [])]
  }

  const trims = (was: TimelineClip, now: TimelineClip, follow: TimelineChange['follow']): string[] => {
    const cut = trimmed(was, now)
    const miss = takeMiss(now, 'length')
    const lines = (['left', 'right'] as const).flatMap((edge) => {
      const wanted = miss?.kind === 'length' && miss.edge === edge ? miss : undefined
      // 没给够的那一句已经说了真动了多少，不重复。
      const covered = wanted && wanted.got === -cut[edge]
      const end = edge === 'left' ? 'Start' : 'End'
      return [
        ...(cut[edge] !== 0 && !covered ? [say(`${cut[edge] > 0 ? 'trimShorten' : 'trimExtend'}${end}`, { clip: nameOf(now), seconds: seconds(cut[edge]) })] : []),
        ...(wanted ? [missLine(wanted)] : []),
      ]
    })
    return lines.map((line, index) => index === lines.length - 1 ? followed(line, follow) : line)
  }

  // 重拍的还叫原来的名字：写「X」换成「X」，看不出换没换。
  const swapLine = (was: TimelineClip, now: TimelineClip): string => {
    const [clip, source] = [nameOf(now), clipText(now) || say('untitled')]
    if (was.sourceNodeId && was.sourceNodeId === now.sourceNodeId) return say('replaceRetake', { clip })
    return clip === source ? say('replaceNamesake', { clip }) : say('replace', { clip, source })
  }

  const clipEdited = ({ was, now, asked, follow, layer }: Change<'edited' | 'moved'> & { was: TimelineClip; now: TimelineClip }): string[] => {
    const clip = nameOf(now)
    const swapped = !sameSource(was, now)
    const cut = trimmed(was, now)
    // 长短没变、画面换了一截：不是两头各裁一刀。
    const slid = !swapped && cut.left !== 0 && cut.left === -cut.right && now.startFrame - was.startFrame !== cut.left
    const kept = (line: string) => now.startFrame === was.startFrame && lengthOf(now) === lengthOf(was) ? say('spanKept', { change: line }) : line
    const [old, current] = [shownItem(was), shownItem(now)] as [ShownClip, ShownClip]
    const sound = now.type === 'image' ? [] : [
      ...(current.audio.gainDb !== old.audio.gainDb ? [say('audioGain', { gain: current.audio.gainDb })] : []),
      ...(current.audio.muted !== old.audio.muted ? [say(current.audio.muted ? 'audioMuted' : 'audioUnmuted')] : []),
      ...(current.audio.fadeInFrames !== old.audio.fadeInFrames ? [say('audioFadeIn', { seconds: seconds(current.audio.fadeInFrames ?? 0) })] : []),
      ...(current.audio.fadeOutFrames !== old.audio.fadeOutFrames ? [say('audioFadeOut', { seconds: seconds(current.audio.fadeOutFrames ?? 0) })] : []),
    ]
    // 黑边、大小、位置每种画幅各一份：改了哪种说哪种；片子只有一种画幅时不提。
    const picture = ([...aspects, 'every'] as const).flatMap((aspect) => {
      const [from, to] = [old.framings[aspect], current.framings[aspect]]
      if (equal(from, to)) return []
      const [before, after] = [cleanFraming(from ?? {}), cleanFraming(to ?? {})]
      const changes = [
        ...(after.fit !== before.fit || !from ? [t(after.fit === 'cover' ? 'timelinePreview.cover' : 'timelinePreview.contain')] : []),
        ...(after.scale !== before.scale ? [say('scale', { scale: percent(after.scale) })] : []),
        ...(after.offsetX !== before.offsetX ? [say('offsetX', { offset: percent(after.offsetX) })] : []),
        ...(after.offsetY !== before.offsetY ? [say('offsetY', { offset: percent(after.offsetY) })] : []),
      ].join(' · ')
      return [aspect !== 'every' && aspects.length > 1 ? say('framingIn', { clip, aspect, changes }) : say('framing', { clip, changes })]
    })
    const miss = takeMiss(now, 'place')
    return [
      ...(swapped ? [kept(swapLine(was, now))] : []),
      ...(slid ? [kept(say('replaceWindow', { clip, seconds: seconds(now.offsetStartFrame) }))] : trims(was, now, follow)),
      ...(miss ? [missLine(miss)] : asked?.moved && (now.startFrame !== was.startFrame || layer !== undefined) ? [onRow(say('move', { clip, time: time(now.startFrame) }), now.type === 'audio', layer)] : []),
      ...(sound.length > 0 ? [say('audio', { clip, changes: sound.join(' · ') })] : []),
      ...picture,
    ]
  }

  const cutLines = ({ was, pieces, lost, follow }: Change<'cut'>): string[] => {
    const clip = wholeName(was)
    const gone = lost.reduce((sum, frames) => sum + frames, 0)
    const joints = lost.flatMap((frames, index) => frames === 0 ? [index + 1] : [])
    const [joint] = joints
    const oneCut = joints.length === 1 && pieces[joint - 1].endFrame === pieces[joint].startFrame
    return [
      ...(gone > 0 ? [followed(say('cutOut', { clip, seconds: seconds(gone) }), follow)] : []),
      ...(joints.length === 0 ? [] : [oneCut ? say('split', { clip, time: time(pieces[joint].startFrame) }) : say('splitParts', { clip, count: pieces.length })]),
    ]
  }

  const seamLines = ({ from, to, was, now, asked }: Change<'seam'>): string[] => {
    const ends = { from: nameOf(from), to: nameOf(to) }
    if (!now) return [say(asked ? 'transitionRemove' : 'transitionLost', ends)]
    if (from.endFrame !== to.startFrame) return [say('transitionIdle', ends)]
    if (!asked) return []
    const type = t(`timelineEditor.transition.types.${now.type}`)
    return [say(was ? 'transitionChange' : 'transitionSet', { ...ends, effect: now.frames === undefined ? type : say('transitionFor', { type, seconds: seconds(now.frames) }) })]
  }

  // 一起放的、一起删的并成一句，落在最前面那一处。
  const groups = new Map<unknown, TimelineChange[]>()
  for (const change of changes) {
    const key = change.kind === 'added' && change.asked?.placed !== undefined ? `placed ${change.asked.placed}`
      : change.kind === 'removed' && change.asked?.gone && isClip(change.was) ? `gone ${change.follow}` : change
    groups.set(key, [...(groups.get(key) ?? []), change])
  }
  const along = { removed: [] as Item[], captionsAdded: 0, transitionsAdded: 0, pushed: 0, captionsMoved: 0, captionsShortened: 0, captionsLengthened: 0 }
  const lines = [...groups.values()].flatMap((group): string[] => {
    const [change] = group
    switch (change.kind) {
      case 'added': {
        const items = group.flatMap((item) => item.kind === 'added' ? [item.now] : [])
        const [item] = items
        if (!isClip(item)) {
          if (!change.asked) { along.captionsAdded += 1; return [] }
          const miss = takeMiss(item, 'place')
          const plain = { ...item, position: undefined, scale: undefined, fontFamily: undefined }
          return [[say('textAdd', { text: item.text, time: time(item.startFrame), style: say(`textStyle_${item.style}`) }), ...layout(plain, item)].join(' · '), ...(miss ? [missLine(miss)] : [])]
        }
        const placed = items.flatMap((one) => takeMiss(one, 'place') ?? []).map(missLine)
        const trimmedAfter = items.flatMap((one) => takeMiss(one, 'length') ?? []).map(missLine)
        const landed = (line: string) => onRow(line, item.type === 'audio', change.layer)
        const line = items.length > 1 ? [landed(say('placeMany', { count: items.length, seconds: seconds(items.reduce((sum, one) => sum + lengthOf(one), 0)) }))]
          // 停在哪、要的是哪，一句话说完。
          : placed.length > 0 ? [] : [landed(say('place', { clip: nameOf(item), start: time(item.startFrame), end: time(item.endFrame) }))]
        return [...line, ...placed, ...trimmedAfter]
      }
      case 'removed': {
        const items = group.flatMap((item) => item.kind === 'removed' ? [item.was] : [])
        if (!change.asked?.gone) { along.removed.push(...items); return [] }
        return isClip(change.was) ? [followed(say('remove', { clips: names(items) }), change.follow)] : [say('textRemove', { clip: nameOf(change.was) })]
      }
      case 'cut': return cutLines(change)
      case 'seam':
        if (!change.asked && !change.was) along.transitionsAdded += 1
        return seamLines(change)
      case 'aspect': {
        const formatGroup = (key: 'aspectBarsTopBottom' | 'aspectBarsLeftRight' | 'aspectBarsBoth' | 'aspectCropped' | 'aspectUnmeasured', clips: readonly TimelineClip[]) =>
          clips.length > 0 ? [say(key, { count: clips.length, clips: clips.map(nameOf).join(say('aspectClipSeparator')) })] : []
        const topBottom = change.impacted.filter(({ impact }) => impact.kind === 'bars' && impact.edges === 'top-bottom').map(({ clip }) => clip)
        const leftRight = change.impacted.filter(({ impact }) => impact.kind === 'bars' && impact.edges === 'left-right').map(({ clip }) => clip)
        const both = change.impacted.filter(({ impact }) => impact.kind === 'bars' && impact.edges === 'both').map(({ clip }) => clip)
        const cropped = change.impacted.filter(({ impact }) => impact.kind === 'crop').map(({ clip }) => clip)
        const impacts = [
          ...formatGroup('aspectBarsTopBottom', topBottom),
          ...formatGroup('aspectBarsLeftRight', leftRight),
          ...formatGroup('aspectBarsBoth', both),
          ...formatGroup('aspectCropped', cropped),
          ...formatGroup('aspectUnmeasured', change.unmeasured),
        ]
        return [impacts.length > 0
          ? say('aspectWithImpact', { aspect: change.toAspect, impacts: impacts.join(say('aspectImpactSeparator')) })
          : say('aspectChanged', { aspect: change.toAspect })]
      }
      default: {
        const { was, now, asked } = change
        if (isClip(was) && isClip(now)) {
          const said = clipEdited({ ...change, was, now })
          if (said.length === 0) along.pushed += 1
          return said
        }
        if (isClip(was) || isClip(now)) return []
        if (asked) return textEdited({ ...change, was, now })
        if (now.startFrame !== was.startFrame) along.captionsMoved += 1
        else if (lengthOf(now) < lengthOf(was)) along.captionsShortened += 1
        else along.captionsLengthened += 1
        return []
      }
    }
  })

  const { removed, ...counts } = along
  const moved = (Object.keys(counts) as (keyof typeof counts)[]).flatMap((what) => counts[what] > 0 ? [say(what, { count: counts[what] })] : [])
  return [
    ...(changes.length === 0 ? [say('unchanged')] : lines),
    ...[...missed.values()].map(missLine),
    ...(removed.length > 0 ? [say('removedAlong', { clips: names(removed) })] : []),
    ...(moved.length > 0 ? [moved.join(' · ')] : []),
  ]
}
