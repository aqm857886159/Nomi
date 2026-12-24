/**
 * [INPUT]: 依赖 three、../../../../../i18n、../model/directorTypes 的 DirectorObject / DirectorScene / Vec3、
 *          ../scene/capture/directorCapture 的 buildCaptureCamera、../scene/ViewportApiContext 的 CaptureCameraReadback
 * [OUTPUT]: 对外提供 describeCharacterPositions（按出片机位投影可见角色 → 画面左右顺序与近远关系的简洁文案，zh / en）
 * [POS]: director/agent 的无标签出片配套辅助：角色名牌不再烧进站位图与 3D-BOX 预演像素后，
 *        把「谁在画面哪一侧」以纯文字交给关键帧与视频生成提示词；复用出片同一套 buildCaptureCamera 投影，不另造相机数学。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as THREE from 'three'
import i18n from '../../../../../i18n'
import type { DirectorObject, DirectorScene, Vec3 } from '../model/directorTypes'
import { buildCaptureCamera } from '../scene/capture/directorCapture'
import type { CaptureCameraReadback } from '../scene/ViewportApiContext'

export type CharacterPositionsLocale = 'zh' | 'en'

export type DescribeCharacterPositionsInput = {
  scene: Pick<DirectorScene, 'objects' | 'visible'>
  camera: CaptureCameraReadback | null | undefined
  subjectPositions?: Readonly<Record<string, Vec3>>
  aspect?: number
  locale?: CharacterPositionsLocale
  /** 预演视频会运镜和走位：仅描述开头画面。 */
  openingFrame?: boolean
}

const CENTER_NDC_THRESHOLD = 0.18
const DEPTH_CUE_MIN_SPREAD = 0.8
const DEPTH_CUE_BAND = 0.25
const DEFAULT_CHARACTER_NAME_RE = /^(?:角色|人偶|人物|Character|Mannequin)\s*(?:\d+|[A-Z])?$/i

export function isDefaultCharacterName(name: string): boolean {
  return DEFAULT_CHARACTER_NAME_RE.test(name.trim())
}

function isObjectVisibleInScene(object: DirectorObject, byId: ReadonlyMap<string, DirectorObject>): boolean {
  let current: DirectorObject | undefined = object
  const visited = new Set<string>()
  while (current) {
    if (visited.has(current.id)) return false
    visited.add(current.id)
    if (!current.visible || current.isAuxiliary) return false
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return true
}

function defaultLocale(): CharacterPositionsLocale {
  const lang = typeof i18n.language === 'string' ? i18n.language.toLowerCase() : 'zh'
  return lang.startsWith('en') ? 'en' : 'zh'
}

type TranslateFn = (key: string, options?: Record<string, unknown>) => string

function horizontalLabel(ndcX: number, t: TranslateFn): string {
  if (ndcX < -CENTER_NDC_THRESHOLD) return t('director.agent.characterPositions.left')
  if (ndcX > CENTER_NDC_THRESHOLD) return t('director.agent.characterPositions.right')
  return t('director.agent.characterPositions.center')
}

export function describeCharacterPositions({
  scene,
  camera,
  subjectPositions,
  aspect = 16 / 9,
  locale = defaultLocale(),
  openingFrame = false,
}: DescribeCharacterPositionsInput): string {
  if (!scene.visible || !camera) return ''
  const byId = new Map(scene.objects.map((object) => [object.id, object]))
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9
  const captureCamera = buildCaptureCamera(
    camera.position,
    { x: camera.pitch, y: camera.yaw, z: camera.roll },
    camera.fov,
    safeAspect,
  )
  const cameraOrigin = new THREE.Vector3(camera.position.x, camera.position.y, camera.position.z)
  const projected: Array<{ name: string; ndcX: number; distance: number }> = []

  for (const object of scene.objects) {
    if (object.type !== 'character') continue
    const name = object.name.trim()
    if (!name || isDefaultCharacterName(name) || !isObjectVisibleInScene(object, byId)) continue
    const world = subjectPositions?.[object.id] ?? (object.parentId ? undefined : object.position)
    if (!world) continue
    const point = new THREE.Vector3(world.x, world.y, world.z)
    const distance = cameraOrigin.distanceTo(point)
    point.project(captureCamera)
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      !Number.isFinite(point.z) ||
      point.x < -1 ||
      point.x > 1 ||
      point.y < -1 ||
      point.y > 1 ||
      point.z < -1 ||
      point.z > 1
    ) continue
    projected.push({ name, ndcX: point.x, distance })
  }

  // 单人或少于两个有名字角色时不输出位置说明。
  if (projected.length < 2) return ''
  projected.sort((a, b) => a.ndcX - b.ndcX || a.distance - b.distance || a.name.localeCompare(b.name))

  const distances = projected.map((item) => item.distance)
  const minDist = Math.min(...distances)
  const maxDist = Math.max(...distances)
  const includeDepth = maxDist - minDist >= DEPTH_CUE_MIN_SPREAD

  const t = i18n.getFixedT(locale === 'en' ? 'en' : 'zh-CN') as unknown as TranslateFn
  const cueSeparator = t('director.agent.characterPositions.cueSeparator')
  const itemSeparator = t('director.agent.characterPositions.itemSeparator')
  const noInterpolation = { interpolation: { prefix: '\u0000', suffix: '\u0000' } }
  const entryTemplate = t('director.agent.characterPositions.entry', noInterpolation)
  const frameTemplate = t(openingFrame ? 'director.agent.characterPositions.openingFrame' : 'director.agent.characterPositions.frame', noInterpolation)
  const parts = projected.map((item) => {
    const cues = [horizontalLabel(item.ndcX, t)]
    if (includeDepth) {
      if (item.distance <= minDist + DEPTH_CUE_BAND) cues.push(t('director.agent.characterPositions.closer'))
      else if (item.distance >= maxDist - DEPTH_CUE_BAND) cues.push(t('director.agent.characterPositions.farther'))
    }
    const cueText = cues.join(cueSeparator)
    return entryTemplate.replace(/\{\{(name|cues)\}\}/g, (_, key: string) => (key === 'name' ? item.name : cueText))
  })

  const itemsText = parts.join(itemSeparator)
  return frameTemplate.replace(/\{\{items\}\}/g, () => itemsText)
}

export type DescribeFrameReadbackInput = {
  scene: Pick<DirectorScene, 'objects' | 'visible'>
  readback: { cameraId: string | null; camera: CaptureCameraReadback | null; subjectPositions?: Readonly<Record<string, Vec3>> } | null | undefined
  aspect?: number
  locale?: CharacterPositionsLocale
  openingFrame?: boolean
}

/** 从离屏采帧回读描述画面内人物位置：黑场或无有效机位时一律返回空串（黑场帧仍会携带默认视口相机回读）。 */
export function describeCapturedFramePositions({
  scene,
  readback,
  aspect,
  locale,
  openingFrame,
}: DescribeFrameReadbackInput): string {
  if (!readback || !readback.cameraId || readback.cameraId === 'black' || !readback.camera) return ''
  return describeCharacterPositions({
    scene,
    camera: readback.camera,
    subjectPositions: readback.subjectPositions,
    aspect,
    locale,
    openingFrame,
  })
}
