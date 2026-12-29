/**
 * [INPUT]: 依赖 react、three、@react-three/fiber 的 useThree/useFrame、@sparkjsdev/spark 的 SparkRenderer、../DirectorEditorContext 的 useDirectorStoreApi / DirectorCardFrameContext、./SceneRegistryContext、
 *          ./sceneRefs 的 isEditorOnly、./cameraMath（cameraQuaternion / THREE_CAMERA_FLIP）、./pipCamera（PipRect / pipCameraIdOf）、./environment/SparkHost 的 DIRECTOR_SPARK_RENDERER_NAME、
 *          ../model/cameraCoordinateSpace / sceneObjectGraph 的机位世界变换；临时可见性、SparkRenderer.autoUpdate 与渲染器状态在 finally 恢复
 *          退出时用 fitPreviewStageSize 限定尺寸，在原场景经 captureFrame 按小窗机位取一帧，不改变调度
 * [OUTPUT]: 对外提供 PipRenderer：每帧在主画布的一块剪裁矩形里用目标机位再渲染一遍场景（editor-only 与辅助物体不画）
 * [POS]: director/scene 的画中画渲染（清单 §2.5 V7）：同一个 WebGL 上下文、同一份场景图，scissor + viewport 内嵌渲染，
 *        不另起渲染器；矩形由 DOM 侧 PipViewport 量好写进 ref。播放/录制中与导演视图（followProgram）跟节目机位，精修停止时显示预览机位；没有机位 → 不画（DOM 盖黑场）。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { SparkRenderer } from '@sparkjsdev/spark'
import { fitPreviewStageSize } from '../../../../preview/previewStageLayout'
import { DirectorCardFrameContext, useDirectorStoreApi } from '../DirectorEditorContext'
import { exportAspectRatio } from '../model/cameraLens'
import { DIRECTOR_SPARK_RENDERER_NAME } from './environment/SparkHost'
import { cameraQuaternion, THREE_CAMERA_FLIP } from './cameraMath'
import { pipCameraIdOf, type PipRect } from './pipCamera'
import { isEditorOnly } from './sceneRefs'
import { useSceneRegistry } from './SceneRegistryContext'
import { transformCameraPose } from '../model/cameraCoordinateSpace'
import { sceneFrame } from '../model/sceneObjectGraph'

export function PipRenderer({ rectRef, followProgram = false }: { rectRef: React.MutableRefObject<PipRect>; followProgram?: boolean }): null {
  const { gl, scene, size } = useThree()
  const store = useDirectorStoreApi()
  const registry = useSceneRegistry()
  const pipCamera = React.useMemo(() => new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 2000), [])
  const previousViewport = React.useMemo(() => new THREE.Vector4(), [])
  const previousScissor = React.useMemo(() => new THREE.Vector4(), [])

  const card = React.useContext(DirectorCardFrameContext)
  React.useImperativeHandle(card, () => async () => {
    const state = store.getState()
    const cameraId = pipCameraIdOf(state, { followProgram })
    if (!cameraId) return null
    // 小窗量到的画幅优先。收起时仍按小窗的导出画幅使用同一机位。
    const rect = rectRef.current
    const edge = 480
    const ratio = rect && rect.width > 0 && rect.height > 0
      ? rect.width / rect.height
      : (exportAspectRatio(state.project.exportRatio) ?? 16 / 9)
    const size = fitPreviewStageSize({ containerWidth: edge, containerHeight: edge, ratioWidth: ratio * edge, ratioHeight: edge })
    const frame = await registry.captureFrame({ cameraId, ...size, burnLabels: false })
    return frame?.dataUrl ?? null
  }, [followProgram, rectRef, registry, store])

  useFrame(() => {
    const rect = rectRef.current
    if (!rect || rect.width < 8 || rect.height < 8) return
    const state = store.getState()
    const sceneData = state.activeScene()
    const cameraId = pipCameraIdOf(state, { followProgram })
    const data = cameraId ? sceneData.cameras.find((camera) => camera.id === cameraId) : undefined
    if (!data) return
    const pose = state.evaluatedPoses[data.id]
    const rotation = pose?.rotation ?? { x: data.pitch, y: data.yaw, z: data.roll }
    const world = transformCameraPose({ position: pose?.position ?? data.position, pitch: rotation.x, yaw: rotation.y, roll: rotation.z, fov: pose?.fov ?? data.fov }, sceneFrame(sceneData.sceneConfig))
    const position = world.position
    pipCamera.position.set(position.x, position.y, position.z)
    pipCamera.quaternion.copy(cameraQuaternion(world.pitch, world.yaw, world.roll)).multiply(THREE_CAMERA_FLIP)
    pipCamera.fov = world.fov
    pipCamera.aspect = rect.width / rect.height
    pipCamera.updateProjectionMatrix()

    // 成片视角：编辑辅助物（网格、机位模型、路标、gizmo）与「辅助物体」都不画
    const hidden: THREE.Object3D[] = []
    scene.traverse((object) => {
      if (object.visible && isEditorOnly(object)) {
        object.visible = false
        hidden.push(object)
      }
    })
    for (const object of sceneData.objects) {
      if (!object.isAuxiliary) continue
      const root = registry.get(object.id)
      if (root?.visible) {
        root.visible = false
        hidden.push(root)
      }
    }

    const sparkObject = scene.getObjectByName(DIRECTOR_SPARK_RENDERER_NAME)
    const spark = sparkObject instanceof SparkRenderer ? sparkObject : null
    const previousSparkAutoUpdate = spark?.autoUpdate
    gl.getViewport(previousViewport)
    gl.getScissor(previousScissor)
    const scissorWasOn = gl.getScissorTest()
    const yFromBottom = size.height - rect.y - rect.height
    try {
      // 画中画复用主视口本帧已排序的泼溅缓冲：若任由 SparkRenderer 以 pipCamera 跑 autoUpdate，
      // 会在 mainCamera ↔ pipCamera 间来回重排并触发 onDirty → invalidate() 死循环。
      if (spark) spark.autoUpdate = false
      gl.setScissorTest(true)
      gl.setViewport(rect.x, yFromBottom, rect.width, rect.height)
      gl.setScissor(rect.x, yFromBottom, rect.width, rect.height)
      gl.render(scene, pipCamera)
    } finally {
      if (spark && previousSparkAutoUpdate !== undefined) spark.autoUpdate = previousSparkAutoUpdate
      gl.setScissorTest(scissorWasOn)
      gl.setScissor(previousScissor)
      gl.setViewport(previousViewport)
      for (const object of hidden) object.visible = true
    }
  }, 2)

  return null
}
