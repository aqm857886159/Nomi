import type { DesktopAssetDto, DesktopAssetFoldersState } from '../desktop/bridge'
import type { StoryboardPlan } from '../workbench/generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasEdge, GenerationCanvasNode, TiptapDocJson } from '../workbench/generationCanvas/model/generationCanvasTypes'
import { editTimeline, withTimelineView } from '../workbench/timeline/kernel/timelineKernel'
import { createDefaultTimeline, saveTimeline } from '../workbench/timeline/kernel/timelineSavedForm'
import type { WorkbenchDocument } from '../workbench/workbenchTypes'
import type { Locale } from './tour'

export const projectId = 'dusk-memory'
export const designId = 'dusk-storyboard'
export const quoteNodeId = 'shot-1-video'
export const imageModel = 'gemini-3-pro-image-preview'
export const firstModel = 'kling-v3'
export const lastModel = 'doubao-seedance-2.5'

export type Media = {
  stills: [string, string, string]
  references: [string, string, string]
  alternatives: [string, string]
}

const projectTitle: Record<Locale, string> = { 'zh-CN': '黄昏拾忆', en: 'Dusk Memory' }

const copy = {
  'zh-CN': {
    kling: '可灵 3.0', script: '剧本', plan: '分镜表', note: '导演备注', director: '巷口机位预演',
    direction: '保留黄昏的侧逆光。先慢推，让观众看见胸灯闪烁，再切到男孩的眼睛。最后跟着两人的背影走。',
    references: ['小机器人', '小男孩', '黄昏老街'],
    descriptions: ['黄铜外壳，胸口一盏小黄灯', '姜黄色连帽衫，旧帆布书包', '砖墙夹着一条石板路，街灯刚亮'],
    shots: ['墙角的微光', '相遇', '带它回家'],
    story: [
      '一阵风把落叶吹进巷口。砖墙边，一只小机器人歪着脑袋，胸口的小灯忽明忽暗。',
      '放学的小男孩停下脚步。他蹲下来，向小机器人伸出手。那点微光映进了他的眼睛。',
      '男孩抱起机器人，沿着石板路走向街尾。路灯一盏盏亮起来，机器人胸口的灯也不闪了。',
    ],
    prompts: [
      '在 @黄昏老街 缓慢推近墙边的 @小机器人，暖黄色的胸灯微微闪烁。',
      '浅景深特写，@小男孩 蹲在 @小机器人 面前，眼中映着一点暖光。',
      '跟拍 @小男孩 抱着 @小机器人 穿过 @黄昏老街，远处路灯亮起。',
    ],
    folders: ['角色与场景定妆', '分镜关键帧'], workflow: '关键帧 → 图生视频',
    tracks: { image: '图片轨', video: '视频轨', audio: '音频轨' }, audio: '街巷环境声', clip: '粗剪',
    skill: '分镜导演', skillDescription: '把故事拆成镜头，为每一镜选好景别和运镜。', replay: 'Agent 回放',
  },
  en: {
    kling: 'Kling 3.0', script: 'Script', plan: 'Storyboard', note: 'Director’s notes', director: 'Alley blocking',
    direction: 'Keep the dusk rim light. Push in until we see the flicker, cut to the boy’s eyes, then follow the pair home.',
    references: ['Little Robot', 'Boy', 'Old Street at Dusk'],
    descriptions: ['Brass shell with a small amber chest lamp', 'Ochre hoodie and a worn canvas bag', 'Street lamps flicker on along a brick alley'],
    shots: ['A flicker by the wall', 'The encounter', 'Taking it home'],
    story: [
      'Wind blows leaves into an alley. A little robot tilts its head against the brick wall. The lamp in its chest flickers.',
      'A boy on his way home from school stops, crouches and holds out a hand. A tiny light shines in his eyes.',
      'He carries the robot down the cobblestones. As the street lamps come on one by one, the light in its chest steadies.',
    ],
    prompts: [
      'Push in on @Little Robot by the wall on @Old Street at Dusk. Its amber chest lamp flickers.',
      'Shallow focus on @Boy crouching beside @Little Robot. A warm glint catches his eye.',
      'Follow @Boy carrying @Little Robot down @Old Street at Dusk as the lamps come on.',
    ],
    folders: ['Cast and setting', 'Keyframes'], workflow: 'Keyframe → Image to video',
    tracks: { image: 'Images', video: 'Video', audio: 'Audio' }, audio: 'Street ambience', clip: 'Rough cut',
    skill: 'Storyboard director', skillDescription: 'Break a story into shots and plan the framing and camera moves.', replay: 'Agent replay',
  },
}

const timestamp = Date.parse('2026-12-07T12:00:00Z')
const block = (text: string, level?: number) => ({
  ...(level ? { type: 'heading', attrs: { level } } : { type: 'paragraph' }),
  content: [{ type: 'text', text }],
})
const image = (id: string, url: string, versionNo = 1) => ({
  type: 'image' as const, id: id + '-v' + versionNo, versionNo, url,
  previewState: 'source' as const, createdAt: timestamp + versionNo,
})

export function createSample(locale: Locale, media: Media) {
  const words = { ...copy[locale], title: projectTitle[locale] }
  const document: WorkbenchDocument = {
    id: 'script', title: words.title + ' · ' + words.script, version: 1, updatedAt: timestamp,
    contentJson: { type: 'doc', content: [
      block(words.title, 1),
      ...words.story.flatMap((text, i) => [block(words.shots[i], 2), block(text)]),
    ] } satisfies TiptapDocJson,
  }
  const anchors: StoryboardPlan['anchors'] = words.references.map((name, i) => ({
    id: ['robot', 'boy', 'street'][i], kind: i === 2 ? 'scene' : 'character',
    name, description: words.descriptions[i], carrier: 'visual', modelKey: imageModel, modelVendor: 'apimart',
    referenceUrl: media.references[i], referenceKind: 'image',
  }))
  const plan: StoryboardPlan = {
    title: words.title + ' · ' + words.plan, aspectRatio: '16:9', anchors,
    shots: words.prompts.map((prompt, i) => ({
      index: i + 1, shotId: 'shot-' + (i + 1), prompt, modelVendor: 'apimart',
      anchorIds: anchors.filter(anchor => prompt.includes('@' + anchor.name)).map(anchor => anchor.id),
      ...(i === 1 ? {
        shotKind: 'image', modelKey: imageModel, durationSec: 3, modeId: 't2i',
        params: { resolution: '2K', aspect_ratio: '16:9' },
      } : {
        shotKind: 'video', modelKey: i === 0 ? firstModel : lastModel, durationSec: 5, modeId: i === 0 ? 'i2v' : 'first',
        params: i === 0 ? { mode: 'std', duration: 5, audio: false } : { resolution: '720p', duration: 5 },
        referenceBindings: { [i === 0 ? 'image_ref' : 'first_frame']: [{ url: media.stills[i], name: words.shots[i] }] },
      }),
    })),
  }
  const nodes: GenerationCanvasNode[] = media.references.map((url, i) => ({
    id: anchors[i].id, title: anchors[i].name, prompt: anchors[i].description,
    kind: i === 2 ? 'scene' : 'character', categoryId: i === 2 ? 'scene' : 'cast',
    position: { x: 80 + (i % 2) * 380, y: 110 }, status: 'success', result: image(anchors[i].id, url),
    meta: { modelKey: imageModel, modelVendor: 'apimart', storyboardDesignId: designId,
      anchorId: anchors[i].id, referenceSheet: true, frozen: true },
  }))
  const edges: GenerationCanvasEdge[] = []
  const size = { width: 300, height: 169 }
  const clips = plan.shots.map((shot, i) => {
    const id = shot.shotId + '-still'
    const title = words.shots[i]
    const video = shot.shotKind === 'video'
    const history = (i === 0 ? [media.stills[i], ...media.alternatives] : [media.stills[i]])
      .map((url, index, versions) => image(id, url, versions.length - index))
    const position = { x: i === 2 ? 460 : 80, y: i === 0 ? 110 : 395 }
    const identity = { storyboardDesignId: designId, creationDocumentId: document.id, shotId: shot.shotId, modelVendor: 'apimart' }
    nodes.push({
      id, title, kind: 'image', categoryId: 'shots', status: 'success', position, size, prompt: shot.prompt,
      result: history[0], resultVersionMax: history.length, history, shotIndex: video ? undefined : shot.index,
      meta: { ...identity, modelKey: imageModel, resolution: '2K', aspect_ratio: '16:9',
        storyboardKeyframe: video, imageWidth: 480, imageHeight: 270, imageAspectRatio: 16 / 9 },
    })
    if (video) {
      const target = shot.shotId + '-video'
      nodes.push({
        id: target, title, kind: 'video', categoryId: 'shots', status: 'idle', shotIndex: shot.index,
        position: { ...position, x: position.x + 380 }, size, prompt: shot.prompt,
        meta: { ...identity, modelKey: shot.modelKey, ...shot.params,
          archetype: { id: i === 0 ? 'kling-3.0' : 'seedance-2.5-apimart', modeId: shot.modeId } },
      })
      edges.push({ id: 'edge-' + id, source: id, target, mode: 'first_frame' })
    }
    return {
      id: 'clip-' + i, label: title, sourceNodeId: id, type: 'image' as const, url: media.stills[i],
      startFrame: i * 90, endFrame: (i + 1) * 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0,
    }
  })
  nodes.push(
    { id: 'direction', title: words.note, kind: 'text', categoryId: 'shots', position: { x: 80, y: 685 },
      contentJson: { type: 'doc', content: [block(words.direction)] }, size: { width: 325, height: 190 } },
    { id: 'rough-cut', title: words.clip, kind: 'clip', categoryId: 'shots', position: { x: 460, y: 685 } },
    { id: 'ambience', title: words.audio, kind: 'audio', categoryId: 'audio', position: { x: 80, y: 110 } },
  )
  const edited = editTimeline(createDefaultTimeline(), [
    { kind: 'aspect', aspectRatio: '16:9', authority: 'storyboard' },
    {
      kind: 'place', whenOccupied: 'refuse', clips: clips.map(clip => ({ clip, startFrame: clip.startFrame })),
      transitions: [{ fromClipId: clips[0].id, toClipId: clips[1].id, type: 'dissolve', durationFrames: 12 }],
    },
  ])
  if (!edited.ok) throw new Error('Demo timeline refused: ' + edited.diagnostics[0]?.code)
  const timeline = saveTimeline(withTimelineView(edited.timeline, { playheadFrame: 45 }), null)
  const labels = new Map(Object.entries(words.tracks))
  for (const track of timeline.tracks) {
    if (track.type) track.label = labels.get(track.type) ?? track.label
  }
  const folders: DesktopAssetFoldersState = {
    version: 1, folders: words.folders.map((label, order) => ({ id: 'folder-' + order, label, order })), assignments: {},
  }
  const assets: DesktopAssetDto[] = [media.references, media.stills].flatMap((urls, group) => urls.map((url, i) => {
    const folder = folders.folders[group].id
    folders.assignments[url] = folder
    const name = (group === 0 ? words.references : words.shots)[i] + '.webp'
    const time = new Date(timestamp + group * 10 + i).toISOString()
    return { id: folder + '-' + i, projectId, userId: 'demo', name, createdAt: time, updatedAt: time,
      data: { url, mediaType: 'image', relativePath: folder + '/' + name } }
  }))
  return { projectId, words, document, plan, nodes, edges, timeline, assets, folders }
}

export type Sample = ReturnType<typeof createSample>
