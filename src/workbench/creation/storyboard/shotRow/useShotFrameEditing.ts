import React from 'react'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { ModelOption } from '../../../../config/models'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import {
  appendEmptyGeneratedFrame,
  moveShotFrameById,
  openingGeneratedFrame,
  removeShotFrameById,
  restoreInactiveFirstFrameDraft,
  setShotEndpointChoice,
  shotFrameById,
} from '../../../../../electron/shared/storyboard/shotFrames'
import type { ShotFrameExecState } from '../exec/storyboardRowStatus'
import { resolveShotFrameDisplay, resolveTemporalFrameCapability, type ResolvedShotFrameDisplay } from '../../../../../electron/shared/storyboard/shotFrameResolver'

/**
 * 分镜行多画面交互状态机：管理「当前编辑的是视频还是某张画面」、「更换首尾」选两张、
 * 段间过渡对选择，以及增删移/恢复草稿等落回 `PlanShot` 的纯状态转换。
 */
export function useShotFrameEditing(input: {
  shot: PlanShot
  isImageShot: boolean
  archetype: ModelArchetype | null
  mode: ArchetypeMode | null
  frameDisplay?: ResolvedShotFrameDisplay
  modelOption: ModelOption | null | undefined
  frameImageUrls?: Readonly<Record<string, string>>
  frameStates?: Readonly<Record<string, ShotFrameExecState>>
  keyframeResultUrl?: string
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
}) {
  const { shot, isImageShot, archetype, mode, frameDisplay: resolvedFrameDisplay, modelOption, frameImageUrls, frameStates, keyframeResultUrl, onUpdate } = input

  const [activeTarget, setActiveTarget] = React.useState<{ kind: 'video' } | { kind: 'frame'; frameId: string }>({ kind: 'video' })
  const [pickingPair, setPickingPair] = React.useState<string[] | null>(null)
  const [selectedTransitionKey, setSelectedTransitionKey] = React.useState<string>('')

  const activeFrame = !isImageShot && activeTarget.kind === 'frame'
    ? shotFrameById(shot, activeTarget.frameId)
    : null
  const activeFrameIndex = activeFrame ? (shot.frames ?? []).findIndex((candidate) => candidate.id === activeFrame.id) : -1

  const temporalCapability = React.useMemo(
    () => resolvedFrameDisplay?.capability ?? resolveTemporalFrameCapability(archetype, mode),
    [resolvedFrameDisplay?.capability, archetype, mode],
  )
  const frameDisplay = React.useMemo(
    () => resolvedFrameDisplay ?? resolveShotFrameDisplay(shot, temporalCapability),
    [resolvedFrameDisplay, shot, temporalCapability],
  )
  const mergedFrameImageUrls = React.useMemo(() => {
    const base: Record<string, string> = { ...(frameImageUrls ?? {}) }
    if (frameStates) {
      for (const [id, state] of Object.entries(frameStates)) {
        if (state.resultUrl && !base[id]) base[id] = state.resultUrl
      }
    }
    const opening = openingGeneratedFrame(shot)
    if (opening && keyframeResultUrl && !base[opening.id]) base[opening.id] = keyframeResultUrl
    return base
  }, [frameImageUrls, frameStates, shot, keyframeResultUrl])

  const activeTransition = React.useMemo(() => {
    if (!frameDisplay.supportsTransitions || !frameDisplay.transitionPairs.length) return null
    return frameDisplay.transitionPairs.find((pair) => `${pair.fromFrameId}:${pair.toFrameId}` === selectedTransitionKey)
      ?? frameDisplay.transitionPairs[frameDisplay.transitionPairs.length - 1]
      ?? null
  }, [frameDisplay.supportsTransitions, frameDisplay.transitionPairs, selectedTransitionKey])

  React.useEffect(() => {
    if (pickingPair && !frameDisplay.canChangePair) setPickingPair(null)
  }, [pickingPair, frameDisplay.canChangePair])

  React.useEffect(() => {
    if (!pickingPair) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setPickingPair(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickingPair])

  const selectVideo = (): void => {
    setPickingPair(null)
    setActiveTarget({ kind: 'video' })
  }
  const selectFrame = (frameId: string): void => {
    setActiveTarget({ kind: 'frame', frameId })
  }
  const togglePairPick = (frameId: string): void => {
    setPickingPair((current) => {
      if (!current) return [frameId]
      if (current.includes(frameId)) return current.filter((id) => id !== frameId)
      if (current.length >= 2) return [current[1]!, frameId]
      return [...current, frameId]
    })
  }
  const confirmPairPick = (): void => {
    if (!pickingPair || pickingPair.length !== 2) return
    const [firstId, secondId] = pickingPair
    onUpdate((latest) => setShotEndpointChoice(latest, {
      modelKey: latest.modelKey ?? modelOption?.modelKey ?? modelOption?.value ?? '',
      modeId: temporalCapability.frameModeId || latest.modeId || '',
      frameIds: [firstId!, secondId!],
    }))
    setPickingPair(null)
  }
  const addFrame = (): void => {
    if (frameDisplay.isAtCapacity) return
    let createdId: string | null = null
    const clearTextOnlyMode = Boolean(mode && mode.slots.length === 0 && (shot.frames?.length ?? 0) === 0 && shot.modeId)
    onUpdate((latest) => {
      const appended = appendEmptyGeneratedFrame(latest)
      createdId = appended.frameId
      return clearTextOnlyMode ? { ...appended.patch, modeId: undefined } : appended.patch
    })
    if (createdId) {
      setPickingPair(null)
      setActiveTarget({ kind: 'frame', frameId: createdId })
    }
  }
  const restoreDraft = (): void => {
    if (!shot.inactiveFirstFrameDraft || frameDisplay.isAtCapacity) return
    let restoredId: string | null = null
    onUpdate((latest) => {
      const patch = restoreInactiveFirstFrameDraft(latest)
      restoredId = patch.frames?.[0]?.id ?? null
      return patch
    })
    if (restoredId) {
      setPickingPair(null)
      setActiveTarget({ kind: 'frame', frameId: restoredId })
    }
  }
  const deleteFrame = (frameId: string): void => {
    let nextFocus: string | null = null
    onUpdate((latest) => {
      const removed = removeShotFrameById(latest, frameId)
      nextFocus = removed.nextFocusFrameId
      return removed.patch
    })
    setActiveTarget(nextFocus ? { kind: 'frame', frameId: nextFocus } : { kind: 'video' })
  }
  const moveFrame = (frameId: string, toIndex: number): void => {
    onUpdate((latest) => moveShotFrameById(latest, frameId, toIndex))
  }

  return {
    activeFrame,
    activeFrameIndex,
    frameDisplay,
    mergedFrameImageUrls,
    activeTransition,
    setSelectedTransitionKey,
    pickingPair,
    startPairPick: () => setPickingPair([]),
    cancelPairPick: () => setPickingPair(null),
    togglePairPick,
    confirmPairPick,
    selectVideo,
    selectFrame,
    addFrame,
    restoreDraft,
    deleteFrame,
    moveFrame,
  }
}
