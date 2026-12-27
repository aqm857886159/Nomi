/**
 * [INPUT]: 依赖 react、three、@react-three/fiber、@react-three/drei 的 GizmoHelper / GizmoViewcube、../../fencedCanvas 的 FencedCanvas、
 *          ./webglContextRecovery 的 attachWebGLContextRecovery、./SceneRegistryContext、./sceneRefs、
 *          ./environment/{SkyGround, PanoramaSphere, SparkHost}、./entities/DirectorEntities、./ViewCamera、./TransformGizmo、./SelectionOutline、./LabelProjector、
 *          ./useViewportPicking、./useTimelinePlayback、./creation/CreationGhosts、./creation/usePathDraw 的 PathDrawGhostState、./TrajectoryVisuals、
 *          ./PipRenderer（画中画剪裁渲染）、./HideEditingHelpers（导演视图收编辑辅助物）、./E2EBridge（E2E 取证桥）、./capture/CaptureBinder（出片渲染登记）、../useCameraMotionRecorder 的 RecordingGhostState、./ViewportApiContext
 *          ../DirectorEditorContext 的 recording（运镜时阻止视图立方跳机位）与 videoRecording（MP4 出片期间挂起交互渲染）
 *          ../../../../generation/pageLayerContext 的 useGenerationPageLayerActive：导演台藏着时停渲染循环
 * [OUTPUT]: 对外提供 DirectorCanvas：主视口的 R3F 画布（frameloop demand 按需渲染、阴影、上下文丢失恢复）+ 全部场景子系统 + 视图立方；
 *           presentation='director'（3D-BOX 导演视图）时不挂视图立方、收掉编辑辅助物、画中画跟节目机位；出片时只暂停视口展示，保留时间轴、骨骼求值与离屏采样
 * [POS]: director/scene 的装配根：DOM 层只把 refs/回调传进来，ViewportPresentation 统一协调主视口、标签、编辑辅助物与画中画。
 *        FrameloopGate 是唯一帧调度主人：藏着（切页 / 列表视图）切 never；仅时间轴播放 / 运镜录制 / MP4 出片 / 泼溅或全景显现期间切 always；
 *        其余可见编辑态恒为 demand（静止 0 draw call），通过单口 directorStore 订阅与非 store 命令式 invalidate 驱动按需出帧。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React, { type JSX } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { GizmoHelper, GizmoViewcube } from '@react-three/drei'
import { FencedCanvas } from '../../fencedCanvas'
import { attachWebGLContextRecovery } from './webglContextRecovery'
import { BoxDrawGhost, PlacementGhost } from './creation/CreationGhosts'
import type { BoxDrawGhostState } from './creation/useBoxDraw'
import type { PlacementGhostState } from './creation/useCharacterPlacement'
import type { PathDrawGhostState } from './creation/usePathDraw'
import type { RecordingGhostState } from '../useCameraMotionRecorder'
import type { PipRect } from './pipCamera'
import { E2EBridge } from './E2EBridge'
import { CaptureBinder } from './capture/CaptureBinder'
import { PipRenderer } from './PipRenderer'
import { TrajectoryVisuals } from './TrajectoryVisuals'
import { HideEditingHelpers } from './HideEditingHelpers'
import { DirectorEntities } from './entities/DirectorEntities'
import { SkyGround } from './environment/SkyGround'
import { PanoramaSphere } from './environment/PanoramaSphere'
import { SparkHost } from './environment/SparkHost'
import { LabelProjector, type ProjectedLabel } from './LabelProjector'
import { createSceneRefRegistry, tagEditorOnly } from './sceneRefs'
import { SceneRegistryContext } from './SceneRegistryContext'
import { SelectionOutline } from './SelectionOutline'
import type { DirectorViewportTheme } from './sceneTheme'
import { TransformGizmo } from './TransformGizmo'
import { useTimelinePlayback } from './useTimelinePlayback'
import { useViewportPicking } from './useViewportPicking'
import { ViewCamera } from './ViewCamera'
import { FREE_CAMERA_HOME, type ViewSettings } from './viewSettings'
import { useDirectorStore, useDirectorStoreApi } from '../DirectorEditorContext'
import { useGenerationPageLayerActive } from '../../../../generation/pageLayerContext'

export type DirectorCanvasProps = {
  theme: DirectorViewportTheme
  viewSettings: ViewSettings
  hoveredRef: React.MutableRefObject<boolean>
  pickingEnabledRef: React.MutableRefObject<boolean>
  placementGhostRef: React.MutableRefObject<PlacementGhostState>
  boxGhostRef: React.MutableRefObject<BoxDrawGhostState>
  pathGhostRef: React.MutableRefObject<PathDrawGhostState>
  recordingGhostRef: React.MutableRefObject<RecordingGhostState>
  pipRectRef: React.MutableRefObject<PipRect>
  aspect: number
  onLabels: (labels: ProjectedLabel[]) => void
  onPovRejected: (reasonKey: string) => void
  presentation?: 'edit' | 'director'
}

function PickingBinder({ enabledRef, onPovRejected }: { enabledRef: React.MutableRefObject<boolean>; onPovRejected: (reasonKey: string) => void }): null {
  useViewportPicking({ enabledRef, onPovRejected })
  return null
}

function PlaybackBinder(): null {
  useTimelinePlayback()
  return null
}

/**
 * 导演台唯一帧调度闸（三态）：
 * - !active → 'never'（切页 / 列表隐藏时彻底停帧）；
 * - 真实时钟驱动（播放 / 运镜录制 / MP4 逐帧出片 / 泼溅或全景显现）→ 'always'；
 * - 其余全部可见态 → 'demand'（静止 0 绘制，任意 directorStore 变更或命令式 invalidate 精准出帧）。
 * 离开 never 或从 always 退回 demand 时补一次边沿 invalidate，保证首帧/收尾帧落屏后再休眠。
 */
function FrameloopGate(): null {
  const active = useGenerationPageLayerActive()
  const store = useDirectorStoreApi()
  const continuous = useDirectorStore(
    (state) => state.timeline.isPlaying || Boolean(state.recording) || Boolean(state.videoRecording) || state.revealBackdropCount > 0,
  )
  const setFrameloop = useThree((state) => state.setFrameloop)
  const invalidate = useThree((state) => state.invalidate)
  const get = useThree((state) => state.get)

  React.useLayoutEffect(() => {
    const state = get()
    const wanted: 'never' | 'always' | 'demand' = !active ? 'never' : continuous ? 'always' : 'demand'
    if (state.frameloop === wanted) return
    setFrameloop(wanted)
    if (wanted === 'never') {
      // 清掉同一 commit 阶段遗留的 demand 帧票据，避免切页隐藏后仍多画一帧重场景
      state.internal.frames = 0
    } else {
      invalidate()
    }
  }, [active, continuous, get, invalidate, setFrameloop])

  React.useEffect(() => {
    return store.subscribe(() => {
      if (get().frameloop === 'demand') invalidate()
    })
  }, [get, invalidate, store])

  return null
}

function ContextRecovery(): null {
  const { gl, invalidate } = useThree()
  React.useEffect(() => attachWebGLContextRecovery(gl.domElement, invalidate), [gl, invalidate])
  return null
}

/** 视图立方住右下：右上是精修属性卡出现的地方（2026-10-04「选中才出」），卡一出就把它盖住。 */
function ViewCube(): JSX.Element {
  const recording = useDirectorStore((state) => Boolean(state.recording))
  const groupRef = React.useRef<THREE.Group>(null)
  React.useLayoutEffect(() => {
    if (groupRef.current) tagEditorOnly(groupRef.current)
  }, [])
  return (
    <group ref={groupRef}>
      <GizmoHelper alignment="bottom-right" margin={[56, 56]}>
        <GizmoViewcube color="#2a2d33" hoverColor="#3b82f6" textColor="#e5e7eb" strokeColor="#6b7280" opacity={0.9} font="20px sans-serif" onClick={recording ? (event) => { event.stopPropagation(); return null } : undefined} />
      </GizmoHelper>
    </group>
  )
}

function ViewportPresentation(props: Pick<DirectorCanvasProps, 'presentation' | 'onLabels' | 'pipRectRef'>): JSX.Element {
  const videoRecording = useDirectorStore((state) => Boolean(state.videoRecording))
  const invalidate = useThree((state) => state.invalidate)
  React.useEffect(() => {
    invalidate()
  }, [invalidate, props.presentation])
  return (
    <>
      <SelectionOutline suspended={videoRecording} />
      {!videoRecording ? <LabelProjector onLabels={props.onLabels} /> : null}
      {props.presentation === 'director' ? <HideEditingHelpers /> : !videoRecording ? <ViewCube /> : null}
      {!videoRecording ? <PipRenderer rectRef={props.pipRectRef} followProgram={props.presentation === 'director'} /> : null}
    </>
  )
}

export function DirectorCanvas(props: DirectorCanvasProps): JSX.Element {
  const registry = React.useMemo(() => createSceneRefRegistry(), [])
  return (
    <FencedCanvas
      frameloop="demand"
      shadows="percentage"
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }}
      camera={{ fov: FREE_CAMERA_HOME.fov, near: 0.1, far: 2000, position: [FREE_CAMERA_HOME.position.x, FREE_CAMERA_HOME.position.y, FREE_CAMERA_HOME.position.z] }}
      style={{ width: '100%', height: '100%' }}
      onCreated={({ gl }) => {
        gl.outputColorSpace = THREE.SRGBColorSpace
      }}
    >
      <SceneRegistryContext.Provider value={registry}>
        <ContextRecovery />
        <FrameloopGate />
        <SkyGround theme={props.theme} />
        <PanoramaSphere />
        <SparkHost />
        <DirectorEntities />
        <ViewCamera settings={props.viewSettings} hoveredRef={props.hoveredRef} overview={props.presentation === 'director'} />
        <TransformGizmo />
        <PlacementGhost ghostRef={props.placementGhostRef} />
        <BoxDrawGhost ghostRef={props.boxGhostRef} />
        <TrajectoryVisuals ghostRef={props.pathGhostRef} recordingGhostRef={props.recordingGhostRef} />
        <PickingBinder enabledRef={props.pickingEnabledRef} onPovRejected={props.onPovRejected} />
        <PlaybackBinder />
        <ViewportPresentation presentation={props.presentation} onLabels={props.onLabels} pipRectRef={props.pipRectRef} />
        <CaptureBinder />
        <E2EBridge />
      </SceneRegistryContext.Provider>
    </FencedCanvas>
  )
}
