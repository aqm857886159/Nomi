import type { ModelOption } from '../../../config/models'
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../../workbench/generationCanvas/agent/storyboardPlan'
import type { ShotFrame, FrameTransition } from '../../../../electron/shared/storyboard/shotFrames'
import { labExec } from '../storyboard/storyboardFixtures'
import type { ShotRowExec } from '../../../workbench/creation/storyboard/exec/storyboardRowStatus'

function frameSvg(from: string, to: string, accent: string, tag: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100" preserveAspectRatio="none">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>`
    + `<rect width="160" height="100" fill="url(#g)"/>`
    + `<circle cx="118" cy="34" r="18" fill="${accent}" opacity="0.45"/>`
    + `<rect x="14" y="68" width="54" height="18" rx="4" fill="rgba(0,0,0,0.28)"/>`
    + `<text x="20" y="81" font-family="system-ui" font-size="10" fill="rgba(255,255,255,0.78)">${tag}</text>`
    + `</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

export const STILL_DOOR = frameSvg('#2a3140', '#11151d', '#d97757', 'door')
export const STILL_WATCH = frameSvg('#3b3228', '#15120f', '#e6c28b', 'watch')
export const STILL_TRACK = frameSvg('#202a36', '#0e1319', '#8fa7bf', 'tracks')
export const STILL_TRAIN = frameSvg('#38282b', '#130e10', '#d48b6a', 'train')
export const STILL_PLATFORM = frameSvg('#2e2b3d', '#14121b', '#c9a679', 'station')
export const STILL_LINXIA = frameSvg('#4a302b', '#1d1412', '#d97757', 'linxia')

const GALLERY = [STILL_WATCH, STILL_DOOR, STILL_TRACK, STILL_TRAIN, STILL_PLATFORM] as const

export const FRAMES_VIDEO_MODELS: ModelOption[] = [
  { value: 'flux-3-video', label: 'FLUX 3 Video', vendor: 'apimart', vendorName: 'APIMart', modelKey: 'flux-3-video', kind: 'video', meta: { archetypeId: 'flux-3-video' } },
  { value: 'kling-v4', label: 'Kling 4', vendor: 'apimart', vendorName: 'APIMart', modelKey: 'kling-v4', kind: 'video', meta: { archetypeId: 'kling-v4' } },
  { value: 'dreamina-multiframe', label: 'Dreamina Multiframe', vendor: 'dreamina', vendorName: 'Dreamina', modelKey: 'dreamina-multiframe', kind: 'video', meta: { archetypeId: 'dreamina-multiframe' } },
]

export const FRAMES_IMAGE_MODELS: ModelOption[] = [
  { value: 'nano-banana-2', label: 'Nano Banana 2', vendor: 'kie', vendorName: 'kie', modelKey: 'nano-banana-2', kind: 'image', meta: { archetypeId: 'nano-banana-2' } },
]

export const FRAMES_ALL_MODELS: ModelOption[] = [...FRAMES_IMAGE_MODELS, ...FRAMES_VIDEO_MODELS]

export type LabLang = 'zh' | 'en'

export function framesAnchors(lang: LabLang): PlanAnchor[] {
  return [
    {
      id: 'a-linxia',
      kind: 'character',
      name: lang === 'en' ? 'Lin Xia' : '林夏',
      description: lang === 'en' ? 'Red trench coat in rain, calm gaze' : '红色风衣，雨中神情克制',
      carrier: 'visual',
      modelKey: 'nano-banana-2',
      referenceUrl: STILL_LINXIA,
    },
  ]
}

export function buildZeroFrameShot(lang: LabLang): PlanShot {
  return {
    index: 1,
    shotId: 'shot-s01',
    shotKind: 'video',
    title: lang === 'en' ? 'Blackout' : '候车厅停电',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'flux-3-video',
    modelVendor: 'apimart',
    modeId: 't2v',
    prompt: lang === 'en'
      ? 'Lights in the waiting hall go out one by one. Camera pushes slowly toward the rain-streaked glass door.'
      : '候车厅的灯依次熄灭。镜头缓缓推向玻璃门外的雨幕。',
  }
}

export function buildOneFrameShot(lang: LabLang): { shot: PlanShot; frameImageUrls: Record<string, string> } {
  const charName = lang === 'en' ? 'Lin Xia' : '林夏'
  const shot: PlanShot = {
    index: 2,
    shotId: 'shot-s02',
    shotKind: 'video',
    title: lang === 'en' ? 'At the Door' : '林夏推门',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'kling-v4',
    modelVendor: 'apimart',
    modeId: 'i2v',
    prompt: lang === 'en'
      ? 'She pushes open the glass door and steps onto the rain-slick platform.'
      : '她推开玻璃门，迈上湿漉漉的站台。',
    frames: [
      {
        id: 'frame-1',
        role: 'first',
        source: {
          kind: 'generate',
          prompt: lang === 'en'
            ? 'She pushes open the glass door, raindrops clinging to her red coat, platform lights reflected on her face.'
            : '她推开玻璃门，红色风衣沾着雨珠，站台的灯光映在她脸上。',
          modelKey: 'nano-banana-2',
          modelVendor: 'kie',
          referenceBindings: {
            image_ref: [{ url: STILL_LINXIA, name: charName, anchorId: 'a-linxia' }],
          },
          autoReferenced: ['a-linxia'],
        },
      },
    ],
  }
  return { shot, frameImageUrls: { 'frame-1': STILL_DOOR } }
}

export function buildTwoFrameShot(lang: LabLang, missingSecond = false): { shot: PlanShot; frameImageUrls: Record<string, string> } {
  const shot: PlanShot = {
    index: 3,
    shotId: 'shot-s03',
    shotKind: 'video',
    title: lang === 'en' ? 'The Watch' : '举起怀表',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'kling-v4',
    modelVendor: 'apimart',
    modeId: 'i2v',
    prompt: lang === 'en'
      ? 'Lin Xia folds her umbrella and lifts the brass pocket watch from her pocket.'
      : '林夏收起伞，从口袋里取出怀表。镜头跟着她的手缓缓抬起。',
    frames: [
      { id: 'frame-1', role: 'first', source: { kind: 'generate', prompt: lang === 'en' ? 'Red coat folding umbrella' : '收伞侧身特写' } },
      { id: 'frame-2', role: 'last', source: { kind: 'generate', prompt: lang === 'en' ? 'Close-up of brass pocket watch' : '举起怀表近景' } },
    ],
  }
  return {
    shot,
    frameImageUrls: missingSecond ? { 'frame-1': STILL_DOOR } : { 'frame-1': STILL_DOOR, 'frame-2': STILL_WATCH },
  }
}

export function buildFiveFrameShot(
  lang: LabLang,
  model: 'flux' | 'kling',
  options?: { index?: number; title?: string; missingIndexes?: number[] },
): { shot: PlanShot; frameImageUrls: Record<string, string> } {
  const missing = new Set(options?.missingIndexes ?? [])
  const frames: ShotFrame[] = Array.from({ length: 5 }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: {
      kind: 'generate',
      prompt: lang === 'en' ? `Keyframe ${idx + 1} along the rainy tracks` : `雨夜铁轨第 ${idx + 1} 张关键帧`,
    },
  }))
  const frameImageUrls: Record<string, string> = {}
  frames.forEach((frame, idx) => {
    if (!missing.has(idx + 1)) frameImageUrls[frame.id] = GALLERY[idx % GALLERY.length]!
  })
  const shot: PlanShot = {
    index: options?.index ?? 4,
    shotId: `shot-s0${options?.index ?? 4}`,
    shotKind: 'video',
    title: options?.title ?? (lang === 'en' ? 'Flashback' : '怀表闪回'),
    durationSec: 5,
    anchorIds: [],
    modelKey: model === 'flux' ? 'flux-3-video' : 'kling-v4',
    modelVendor: 'apimart',
    modeId: 'i2v',
    prompt: lang === 'en'
      ? 'The camera passes through the cracked watch glass and races down the tracks into a sunset station.'
      : '镜头穿过怀表的裂纹，沿铁轨向前飞驰，停在夕阳下的旧站台。',
    frames,
  }
  return { shot, frameImageUrls }
}

export function buildTwentyFrameShot(lang: LabLang): { shot: PlanShot; frameImageUrls: Record<string, string> } {
  const frames: ShotFrame[] = Array.from({ length: 20 }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: {
      kind: 'generate',
      prompt: lang === 'en' ? `Dream flash cut frame ${idx + 1}` : `梦境快切画面 ${idx + 1}`,
    },
  }))
  const frameImageUrls: Record<string, string> = {}
  frames.forEach((frame, idx) => {
    frameImageUrls[frame.id] = GALLERY[idx % GALLERY.length]!
  })
  const frameTransitions: FrameTransition[] = frames.slice(0, -1).map((frame, idx) => ({
    fromFrameId: frame.id,
    toFrameId: frames[idx + 1]!.id,
    prompt: idx === 18
      ? (lang === 'en'
        ? 'The station wall clock hands spin backward; Lin Xia stands before the glass door again.'
        : '车站挂钟的指针突然倒转，林夏又站在那扇玻璃门前。')
      : (lang === 'en'
        ? `Quick cut from frame ${idx + 1} to ${idx + 2}`
        : `第 ${idx + 1} 帧切到第 ${idx + 2} 帧`),
  }))
  const shot: PlanShot = {
    index: 6,
    shotId: 'shot-s06',
    shotKind: 'video',
    title: lang === 'en' ? 'Dream Sequence' : '梦境快切',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'dreamina-multiframe',
    modelVendor: 'dreamina',
    modeId: 'multiframe',
    params: { video_resolution: '1080p' },
    prompt: lang === 'en' ? 'Fast dream montage' : '梦境快切总描述',
    frames,
    frameTransitions,
  }
  return { shot, frameImageUrls }
}

export function buildSixShotBatch(lang: LabLang): {
  plan: StoryboardPlan
  frameImageUrlsByShotId: Record<string, Record<string, string>>
  execByShotId: Record<string, ShotRowExec>
} {
  const s1 = buildZeroFrameShot(lang)
  const s2 = buildOneFrameShot(lang)
  const s3 = buildTwoFrameShot(lang, true)
  const s4 = buildFiveFrameShot(lang, 'flux', { index: 4, missingIndexes: [3, 4] })
  const s5 = buildFiveFrameShot(lang, 'kling', {
    index: 5,
    title: lang === 'en' ? 'Train Arrives' : '列车进站',
  })
  s5.shot.prompt = lang === 'en'
    ? 'The train pulls in. Headlights sweep over her red coat as the camera turns with her.'
    : '列车驶入站台，车灯扫过林夏的红风衣，镜头随她转向车头。'
  const s6: PlanShot = {
    index: 6,
    shotId: 'shot-s06',
    shotKind: 'video',
    title: lang === 'en' ? 'Dream Sequence' : '梦境快切',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'dreamina-multiframe',
    modelVendor: 'dreamina',
    modeId: 'multiframe',
    prompt: lang === 'en' ? 'Station clock hands spin backward' : '车站挂钟指针倒转',
    frames: [
      { id: 'frame-1', role: 'first', source: { kind: 'generate', prompt: lang === 'en' ? 'Station clock close-up' : '车站挂钟特写' } },
      { id: 'frame-2', role: 'last', source: { kind: 'generate', prompt: lang === 'en' ? 'Back at the glass door' : '回到玻璃门前' } },
    ],
  }
  const shots = [s1, s2.shot, s3.shot, s4.shot, s5.shot, s6]
  const plan: StoryboardPlan = {
    title: lang === 'en' ? 'Last Train' : '末班车',
    aspectRatio: '16:9',
    anchors: framesAnchors(lang),
    shots,
  }
  const frameImageUrlsByShotId: Record<string, Record<string, string>> = {
    'shot-s02': s2.frameImageUrls,
    'shot-s03': s3.frameImageUrls,
    'shot-s04': s4.frameImageUrls,
    'shot-s05': s5.frameImageUrls,
    'shot-s06': { 'frame-1': STILL_WATCH },
  }
  const execByShotId: Record<string, ShotRowExec> = Object.fromEntries(
    shots.map((shot) => [shot.shotId!, labExec()]),
  )
  return { plan, frameImageUrlsByShotId, execByShotId }
}
