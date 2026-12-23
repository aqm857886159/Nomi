/**
 * [INPUT]: 依赖 react、three、@react-three/fiber 的 useThree/useFrame、three/examples/jsm/postprocessing 的 EffectComposer / RenderPass /
 *          OutlinePass / OutputPass、../DirectorEditorContext、./SceneRegistryContext，以及视口传入的 suspended
 * [OUTPUT]: 对外提供 SelectionOutline：选中实体描边（OutlinePass 半分辨率），无选中时直接渲染，挂起时保留 composer
 * [POS]: director/scene 的渲染出口：接管 R3F 的自动渲染（useFrame 优先级 1），有选中走 composer，否则 gl.render；
 *        出片时保留优先级 1 订阅以抑制 R3F 自动画帧，优先级 0 的时间轴和骨骼照常求值。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { useDirectorStore } from '../DirectorEditorContext'
import { useSceneRegistry } from './SceneRegistryContext'
import { CAMERA_STATE_COLORS } from './sceneTheme'

export function SelectionOutline({ suspended = false }: { suspended?: boolean }): null {
  const { gl, scene, camera, size } = useThree()
  const registry = useSceneRegistry()
  const selection = useDirectorStore((state) => state.selection)
  const composerRef = React.useRef<EffectComposer | null>(null)
  const outlineRef = React.useRef<OutlinePass | null>(null)
  const sizeRef = React.useRef(size)
  React.useLayoutEffect(() => {
    sizeRef.current = size
  }, [size])

  React.useEffect(() => {
    const { width, height } = sizeRef.current
    const composer = new EffectComposer(gl)
    const renderPass = new RenderPass(scene, camera)
    const outline = new OutlinePass(new THREE.Vector2(width, height), scene, camera)
    outline.edgeStrength = 3
    outline.edgeGlow = 0
    outline.edgeThickness = 1
    outline.pulsePeriod = 0
    outline.visibleEdgeColor.set(CAMERA_STATE_COLORS.selected)
    outline.hiddenEdgeColor.set(0x3d3300)
    composer.addPass(renderPass)
    composer.addPass(outline)
    composer.addPass(new OutputPass())
    composer.setSize(width, height)
    outline.resolution.set(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5)))
    composerRef.current = composer
    outlineRef.current = outline
    return () => {
      composer.dispose()
      outline.dispose()
      composerRef.current = null
      outlineRef.current = null
    }
  }, [camera, gl, scene])

  React.useEffect(() => {
    const composer = composerRef.current
    const outline = outlineRef.current
    if (!composer || !outline) return
    composer.setSize(size.width, size.height)
    outline.resolution.set(Math.max(1, Math.floor(size.width * 0.5)), Math.max(1, Math.floor(size.height * 0.5)))
  }, [size.height, size.width])

  const selectedIds = React.useMemo(
    () => [selection.objectId, selection.cameraId, selection.lightId, ...selection.multiObjectIds].filter((id): id is string => Boolean(id)),
    [selection.cameraId, selection.lightId, selection.multiObjectIds, selection.objectId],
  )

  useFrame(() => {
    if (suspended) return
    const composer = composerRef.current
    const outline = outlineRef.current
    if (!composer || !outline) {
      gl.render(scene, camera)
      return
    }
    const objects: THREE.Object3D[] = []
    for (const id of selectedIds) {
      const object = registry.get(id)
      if (object) objects.push(object)
    }
    if (objects.length === 0) {
      gl.render(scene, camera)
      return
    }
    outline.selectedObjects = objects
    composer.render()
  }, 1)

  return null
}
