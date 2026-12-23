// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createDirectorStore } from '../../model/directorStore'
import { DirectorStoreContext } from '../../DirectorEditorContext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { SparkRenderer } from '@sparkjsdev/spark'

const runtime = vi.hoisted(() => ({ three: {} as Record<string, unknown> }))
vi.mock('@react-three/fiber', () => ({ useThree: () => runtime.three }))
import { SparkHost } from './SparkHost'

function mount(store = createDirectorStore({ defaultSceneName: 'Scene' }), { withSplat = true } = {}) {
  if (withSplat && !store.getState().activeScene().objects.some((object) => object.type === 'splat' && object.visible)) {
    const object = { name: 'Splat', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, locked: false }
    store.getState().addObject({ ...object, type: 'splat', visible: true })
  }
  const scene = new THREE.Scene()
  const gl = { getContext: () => ({ getExtension: () => null }) }
  const invalidate = vi.fn()
  runtime.three = { scene, gl, invalidate }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(React.createElement(DirectorStoreContext.Provider, { value: store }, React.createElement(SparkHost))))
  const unmount = () => act(() => root.unmount())
  const spark = scene.children[0] as SparkRenderer
  const dispose = spark ? vi.spyOn(spark, 'dispose') : vi.fn()
  return { scene, spark, unmount, dispose, store, invalidate }
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SparkHost visibility', () => {
  it('does not construct SparkRenderer when the active scene has no visible splat', () => {
    const store = createDirectorStore({ defaultSceneName: 'Scene' })
    const object = { name: 'Group', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, locked: false }
    store.getState().addObject({ ...object, type: 'group', visible: true })
    const { scene, unmount } = mount(store, { withSplat: false })
    try {
      expect(scene.children).toHaveLength(0)
    } finally {
      unmount()
    }
  })

  it.each([false, true])('constructs and disposes SparkRenderer on visible splat transitions (initially visible: %s)', (visible) => {
    const store = createDirectorStore({ defaultSceneName: 'Scene' })
    const object = { name: 'Scene object', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, locked: false }
    store.getState().addObject({ ...object, type: 'group', visible: true })
    const id = store.getState().addObject({ ...object, type: 'splat', visible })
    const { scene, unmount } = mount(store, { withSplat: false })
    try {
      if (visible) {
        expect(scene.children).toHaveLength(1)
        const initial = scene.children[0] as SparkRenderer
        expect(initial.visible).toBe(true)
        const initialDispose = vi.spyOn(initial, 'dispose')
        act(() => store.getState().toggleObjectVisible(id))
        expect(scene.children).toHaveLength(0)
        expect(initialDispose).toHaveBeenCalledTimes(1)
      } else {
        expect(scene.children).toHaveLength(0)
        act(() => store.getState().toggleObjectVisible(id))
        expect(scene.children).toHaveLength(1)
        const created = scene.children[0] as SparkRenderer
        expect(created.visible).toBe(true)
        const createdDispose = vi.spyOn(created, 'dispose')
        act(() => store.getState().deleteObject(id))
        expect(scene.children).toHaveLength(0)
        expect(createdDispose).toHaveBeenCalledTimes(1)
      }
    } finally {
      unmount()
    }
  })

  it('forwards SparkRenderer onDirty notifications to R3F invalidate for demand rendering', () => {
    const { spark, invalidate, unmount } = mount()
    try {
      expect(typeof spark.onDirty).toBe('function')
      spark.dirty = false
      spark.setDirty()
      expect(invalidate).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
    }
  })
})

describe('SparkHost retirement', () => {
  it('cancels an in-flight sort before GPU readback and ignores late dirty signals', async () => {
    const { spark, scene, unmount, dispose, invalidate } = mount()
    spark.enableDriveLod = false
    const update = spark.update({ scene, camera: new THREE.PerspectiveCamera() })
    expect(spark.sorting).toBe(true)
    expect(spark.current.target).not.toBeNull()

    unmount()
    expect(scene.children).toHaveLength(0)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(spark.current.target).toBeNull()
    invalidate.mockClear()
    spark.dirty = false
    spark.setDirty()
    await vi.advanceTimersByTimeAsync(spark.readPause)
    await expect(update).resolves.toBeUndefined()
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('cancels queued updates and sorts on unmount', async () => {
    const { spark, unmount } = mount()
    const update = vi.fn()
    const sort = vi.fn()
    // tsconfig.test.json 同时加载 DOM 与 @types/node：ReturnType<typeof setTimeout> 取末重载（Timeout），直接调用取首重载（number）。
    spark.updateTimeoutId = setTimeout(update, 1) as unknown as SparkRenderer['updateTimeoutId']
    spark.sortTimeoutId = setTimeout(sort, 1) as unknown as SparkRenderer['sortTimeoutId']

    unmount()
    expect(spark.updateTimeoutId).toBeUndefined()
    expect(spark.sortTimeoutId).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(update).not.toHaveBeenCalled()
    expect(sort).not.toHaveBeenCalled()
  })

  it('terminates the LoD worker even with a pending request', async () => {
    const { spark, scene, unmount } = mount()
    const postMessage = vi.fn()
    const terminate = vi.fn()
    vi.stubGlobal('Worker', class {
      postMessage = postMessage
      terminate = terminate
    })
    spark.lodDirty = true
    const update = spark.update({ scene, camera: new THREE.PerspectiveCamera() })
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ name: 'traverseLodTrees' }), expect.anything())
    unmount()
    expect(terminate).toHaveBeenCalledTimes(1)
    expect(spark.lodWorker).toBeNull()
    await vi.advanceTimersByTimeAsync(spark.readPause)
    await expect(update).resolves.toBeUndefined()
  })

  it('disposes each renderer once without touching a replacement host', () => {
    const first = mount()
    const second = mount()
    first.unmount()
    expect(first.dispose).toHaveBeenCalledTimes(1)
    expect(second.dispose).not.toHaveBeenCalled()
    expect(second.scene.children).toEqual([second.spark])
    second.unmount()
    expect(second.dispose).toHaveBeenCalledTimes(1)
  })

  it('disposes an idle host without waiting for a frame', () => {
    const { unmount, dispose } = mount()
    unmount()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})
