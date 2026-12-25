import { createTimelineHistory } from '../history/historyMiddleware'
import { describe, expect, it, beforeEach } from 'vitest'
import { createDefaultTimeline, loadTimeline, saveTimeline, type KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { applyAdoption, buildAdoptedTimeline } from './adoptionApply'
import { adoptGenerationNode } from './adoptGenerationNode'
import { adoptStoryboardBatch } from './adoptStoryboardBatch'
import { getAdoptionProposal, listAdoptionProposals, lookupAdoptionProposal, registerAdoptionProposal, resetAdoptionRegistry } from './adoptionProposalRegistry'
import { timelineRevisionOf } from './adoptionProposalKey'
import { createWorkbenchAdoptionPorts } from './adoptionStorePorts'
import { useWorkbenchStore } from '../workbenchStore'
import type { AdoptionPlace, AdoptionProposalKey } from './adoptionTypes'
import { timelineRevision, withTimelineView } from '../timeline/kernel/timelineKernel'

function clip(id: string, startFrame: number, frameCount = 24): TimelineClip {
  return {
    id,
    type: 'video',
    sourceNodeId: `node-${id}`,
    label: id,
    startFrame,
    endFrame: startFrame + frameCount,
    frameCount,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    url: `https://example.test/${id}.mp4`,
  }
}

/** 一串连着排；拖到哪就放哪的一段用 dropped。 */
const inOrder = (...ids: string[]): AdoptionPlace => ({ kind: 'place', sequence: ids.map((id) => ({ clip: clip(id, 0) })) })
const dropped = (id: string, startFrame: number): AdoptionPlace => ({ kind: 'place', clips: [{ clip: clip(id, startFrame), startFrame }], whenOccupied: 'refuse' })

const withVideo = (...clips: TimelineClip[]): KernelTimeline => loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips }] }).timeline
const videoClips = (timeline: TimelineState) => timeline.tracks.find((track) => track.id === 'videoTrack')?.clips

function key(overrides: Partial<AdoptionProposalKey> = {}): AdoptionProposalKey {
  return {
    runId: 'run-1',
    contractHash: 'contract-1',
    artifactId: 'artifact-1',
    artifactVersion: '1',
    baseRevision: 'base-1',
    destination: 'timeline:video@append',
    ...overrides,
  }
}

describe('P5 E1 adoption bridge', () => {
  beforeEach(() => resetAdoptionRegistry())

  it('retains 200 proposals in registration order and refreshes only on registration', () => {
    const register = (index: number) => registerAdoptionProposal(key({ artifactId: String(index) }), 'applied')
    const first = register(0)
    const second = register(1)
    for (let index = 2; index < 200; index += 1) register(index)
    expect(getAdoptionProposal(second.keyId)).toBe(second)
    const updated = register(0)
    const latest = register(200)
    const proposals = listAdoptionProposals()
    expect(proposals).toHaveLength(200)
    expect(proposals).not.toContain(second)
    expect(proposals).not.toContain(first)
    expect(proposals.slice(-2)).toEqual([updated, latest])
    resetAdoptionRegistry()
    expect(listAdoptionProposals()).toEqual([])
  })

  it('builds an ordered batch without mutating the base timeline', () => {
    const base = createDefaultTimeline()
    const next = buildAdoptedTimeline(base, inOrder('a', 'b'))

    expect(videoClips(base)).toHaveLength(0)
    expect(videoClips(next)?.map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('applies a whole batch with one commit, so one undo restores the old state', () => {
    const base = createDefaultTimeline()
    let live: KernelTimeline = base
    let commits = 0
    const result = applyAdoption({
      readTimeline: () => live,
      commitTimeline: (next) => { commits += 1; live = next },
      restoreTimeline: (old) => { live = old; return true },
    }, inOrder('a', 'b'))

    expect(result.ok).toBe(true)
    expect(commits).toBe(1)
    expect(videoClips(live)).toHaveLength(2)
  })

  it('compensates a failed apply, and reports needs_recovery when compensation fails', () => {
    const base = createDefaultTimeline()
    let restoreCalls = 0
    const recovered = applyAdoption({
      readTimeline: () => base,
      commitTimeline: () => { throw new Error('commit interrupted') },
      restoreTimeline: () => { restoreCalls += 1; return true },
    }, dropped('a', 0))
    expect(recovered).toMatchObject({ ok: false, recovered: true })
    expect(restoreCalls).toBe(1)

    const unrecovered = applyAdoption({
      readTimeline: () => base,
      commitTimeline: () => { throw new Error('commit interrupted') },
      restoreTimeline: () => false,
    }, dropped('a', 0))
    expect(unrecovered).toMatchObject({ ok: false, recovered: false })
  })

  it('returns the original proposal for an exact retry, stale for an external revision, and attention for a new asset version', () => {
    const original = registerAdoptionProposal(key(), 'applied', { clipIds: ['clip-a'], placedCount: 1 })
    const base = createDefaultTimeline()
    const landed = withVideo(clip('clip-a', 0))
    expect(lookupAdoptionProposal(key(), landed)).toEqual({ kind: 'replay', proposal: original })
    expect(lookupAdoptionProposal(key(), base)).toEqual({ kind: 'fresh' })
    expect(lookupAdoptionProposal(key({ baseRevision: 'base-2' }), landed)).toMatchObject({ kind: 'stale', proposal: original })
    expect(lookupAdoptionProposal(key({ artifactVersion: '2' }), landed)).toMatchObject({ kind: 'needs_attention', proposal: original })
  })

  it('uses the same full-content revision as Agent timeline plans', () => {
    const withClip = withVideo(clip('a', 0))
    const changedSourceWindow = withVideo({ ...clip('a', 0), offsetStartFrame: 1 })
    expect(timelineRevisionOf(withClip)).toBe(timelineRevision(withClip))
    expect(timelineRevisionOf(changedSourceWindow)).not.toBe(timelineRevisionOf(withClip))
  })

  it('rejects a same-track overlap as one failed transaction', () => {
    expect(() => buildAdoptedTimeline(withVideo(clip('existing', 0)), dropped('new', 12))).toThrow(/重叠/)
  })

  it('镜头自带的字幕编号被占了就换一个号照样放上，不连累整批', () => {
    const base = loadTimeline({ textClips: [{ id: 't1', text: '第一句', style: 'caption', startFrame: 0, endFrame: 24 }] }).timeline
    const next = buildAdoptedTimeline(base, { kind: 'place', sequence: [{ clip: clip('a', 0), caption: { id: 't1', sourceNodeId: 'node-a', text: '第二句', style: 'caption' } }], startFrame: 24 })
    expect(next.textClips.map(({ id, text }) => ({ id, text }))).toEqual([{ id: 't1', text: '第一句' }, { id: 't1-2', text: '第二句' }])
    expect(videoClips(next)).toHaveLength(1)
  })

  it('replays a landed single artifact at the identical append slot', async () => {
    let live: KernelTimeline = createDefaultTimeline()
    const node = {
      id: 'node-single', kind: 'image', title: '单产物', status: 'success',
      position: { x: 0, y: 0 }, result: { id: 'artifact-single', type: 'image', url: 'data:image/svg+xml,ok', createdAt: 1 },
    } as never
    const ports = {
      readTimeline: () => live,
      commitTimeline: (next: KernelTimeline) => { live = next },
      restoreTimeline: (old: KernelTimeline) => { live = old; return true },
    }
    const first = await adoptGenerationNode(node, { placement: { kind: 'append' }, ports })
    const replay = await adoptGenerationNode(node, { placement: { kind: 'append' }, ports })
    expect(first.status).toBe('applied')
    expect(replay).toMatchObject({ status: 'applied', replayed: true })
  })

  // 回归：采纳 → 撤销 → 再采纳同一个落点。撤销把轴还原成采纳前的原样（baseRevision 与第一次完全相同），
  // 全等键仍在登记处里是 applied；若只看键就当重放，用户会看到「已在时间轴上」而轴上什么都没有。
  it('adopts again after the first adoption was undone instead of replaying a vanished clip', async () => {
    const before = createDefaultTimeline()
    let live: KernelTimeline = before
    const node = {
      id: 'node-single', kind: 'image', title: '单产物', status: 'success',
      position: { x: 0, y: 0 }, result: { id: 'artifact-single', type: 'image', url: 'data:image/svg+xml,ok', createdAt: 1 },
    } as never
    const ports = {
      readTimeline: () => live,
      commitTimeline: (next: KernelTimeline) => { live = next },
      restoreTimeline: (old: KernelTimeline) => { live = old; return true },
    }
    for (const placement of [{ kind: 'frame', startFrame: 75 }, { kind: 'append' }] as const) {
      live = before
      const first = await adoptGenerationNode(node, { placement, ports })
      expect(first).toMatchObject({ status: 'applied', replayed: false })
      live = before // undo
      const again = await adoptGenerationNode(node, { placement, ports })
      expect(again).toMatchObject({ status: 'applied', replayed: false })
      expect(live.tracks.flatMap((track) => track.clips)).toHaveLength(1)
    }
  })

  // 回归：贴尾采纳过一次、轴又被外部编辑之后，用户**再点一次**是一次全新的合法意图
  // （他要的就是第二份）。append 落点必须带上真实解析出的 startFrame，否则这次会被
  // 误判成前一次意图的 stale 重放，用户撞上「时间轴已变化，请重新加入」的死胡同——
  // 重点一次仍然 stale（baseRevision 又变了），他没有任何出路。
  it('adopts a legitimate second copy after an external edit instead of dead-ending on stale', async () => {
    let live: KernelTimeline = createDefaultTimeline()
    const node = {
      id: 'node-single', kind: 'image', title: '单产物', status: 'success',
      position: { x: 0, y: 0 }, result: { id: 'artifact-single', type: 'image', url: 'data:image/svg+xml,ok', createdAt: 1 },
    } as never
    const ports = {
      readTimeline: () => live,
      commitTimeline: (next: KernelTimeline) => { live = next },
      restoreTimeline: (old: KernelTimeline) => { live = old; return true },
    }
    const first = await adoptGenerationNode(node, { placement: { kind: 'append' }, ports })
    expect(first.status).toBe('applied')

    // 外部编辑：往视频轨末尾放一段别的东西（轴的 revision 因此改变）。
    live = buildAdoptedTimeline(live, dropped('external', 600))
    const second = await adoptGenerationNode(node, { placement: { kind: 'append' }, ports })
    expect(second.status).toBe('applied')
    expect(second).toMatchObject({ replayed: false })
  })

  // 回归：补偿必须把**撤销栈也**放回去。commitTimeline 已经压了一层 base 并清空 redo，
  // 只还原 timeline 会在栈里留一条幽灵记录——用户下一次 Cmd+Z 撤到的是「和现在一模一样的轴」，
  // 看起来就是撤销键坏了；同时被清掉的 redo 历史再也回不来。
  it('restores the undo and redo stacks when a failed apply is compensated', () => {
    const base = createDefaultTimeline()
    const earlier = withTimelineView(base, { scale: 2 })
    const redoEntry = withTimelineView(base, { scale: 3 })
    useWorkbenchStore.setState({
      timeline: base,
      timelineHistory: createTimelineHistory(),
    })

    useWorkbenchStore.getState().timelineHistory.temporal.setState({ pastStates: [{ value: earlier }], futureStates: [{ value: redoEntry }] })

    // 让写入后的校验失败（reducer 静默吞掉片段）→ 走 compensation 分支。
    const workbenchAdoptionPorts = createWorkbenchAdoptionPorts()
    const failing = {
      ...workbenchAdoptionPorts,
      readTimeline: () => useWorkbenchStore.getState().timeline,
      commitTimeline: (_next: KernelTimeline, old: KernelTimeline) => {
        workbenchAdoptionPorts.commitTimeline(withTimelineView(old, { scale: 4 }), old)
      },
    }
    const result = applyAdoption(failing, dropped('ghost', 0))
    expect(result.ok).toBe(false)

    const after = useWorkbenchStore.getState()
    expect(after.timelineHistory.entries.pastStates.map(entry => entry.value)).toEqual([earlier])
    expect(after.timelineHistory.entries.futureStates.map(entry => entry.value)).toEqual([redoEntry])
  })

  it('adopts a storyboard batch in supplied shot order as one proposal', async () => {
    let live: KernelTimeline = createDefaultTimeline()
    const nodes = [0, 1].map((index) => ({
      id: `batch-node-${index}`, kind: 'image', title: `镜头 ${index + 1}`, status: 'success', shotIndex: index + 1,
      position: { x: 0, y: 0 }, result: { id: `batch-artifact-${index}`, type: 'image', url: `data:image/svg+xml,${index}`, createdAt: index + 1 },
    })) as never
    const ports = {
      readTimeline: () => live,
      commitTimeline: (next: KernelTimeline) => { live = next },
      restoreTimeline: (old: KernelTimeline) => { live = old; return true },
    }
    const units = [
      { nodeId: 'batch-node-0', shotIndex: 1, role: 'still' as const },
      { nodeId: 'batch-node-1', shotIndex: 2, role: 'still' as const },
    ]
    const first = await adoptStoryboardBatch({ units, readNodes: () => nodes, ports })
    expect(first).toMatchObject({ status: 'applied', replayed: false })
    expect(first.placedItems?.map((item) => item.startFrame)).toEqual([0, 90])
    expect(first.status === 'applied' ? first.proposal.placedCount : 0).toBe(2)
    const replay = await adoptStoryboardBatch({ units, readNodes: () => nodes, ports })
    expect(replay).toMatchObject({ status: 'applied', replayed: true })
  })

  it('50 镜带台词从分镜排好：看不到的轨上占着同样的编号，也没有两个一样，一句不少', async () => {
    const hidden = ['storyboard-caption-board-7', 'storyboard-caption-board-7-2', 'storyboard-caption-board-50']
    const opened = loadTimeline({ tracks: [{ id: 'text-2', kind: 'text', clips: hidden.map((id) => ({ id })) }] })
    let live: KernelTimeline = opened.timeline
    const shots = Array.from({ length: 50 }, (_, index) => index + 1)
    const nodes = shots.map((shot) => ({
      id: `board-${shot}`, kind: 'image', title: `镜头 ${shot}`, status: 'success', shotIndex: shot, position: { x: 0, y: 0 },
      meta: { dialogue: `第 ${shot} 句` }, result: { id: `shot-${shot}`, type: 'image', url: `data:image/svg+xml,${shot}`, createdAt: shot },
    })) as never
    const result = await adoptStoryboardBatch({
      units: shots.map((shot) => ({ nodeId: `board-${shot}`, shotIndex: shot, role: 'still' as const })), readNodes: () => nodes,
      ports: { readTimeline: () => live, commitTimeline: (next) => { live = next }, restoreTimeline: (old) => { live = old; return true } },
    })
    expect(result).toMatchObject({ status: 'applied', replayed: false })
    const saved = JSON.parse(JSON.stringify(saveTimeline(live, opened.unread))) as { tracks: { clips: { id: string }[] }[]; textClips: { id: string; text: string }[] }
    expect(saved.textClips.map((clip) => clip.text)).toEqual(shots.map((shot) => `第 ${shot} 句`))
    const ids = [...saved.tracks.flatMap((track) => track.clips), ...saved.textClips].map((clip) => clip.id)
    expect(ids).toHaveLength(50 + 50 + hidden.length)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
  })

  it('emits timeline.adopted only on newly landed clips and skips idempotent replays', async () => {
    const tracked: unknown[] = []
    const previousWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      nomiDesktop: {
        telemetry: {
          track: (payload: unknown) => {
            tracked.push(payload)
            return Promise.resolve({ queued: true })
          },
        },
      },
    }
    try {
      let live: KernelTimeline = createDefaultTimeline()
      const ports = {
        readTimeline: () => live,
        commitTimeline: (next: KernelTimeline) => { live = next },
        restoreTimeline: (old: KernelTimeline) => { live = old; return true },
      }
      const editNode = {
        id: 'telemetry-edit-node',
        kind: 'image',
        title: '精修镜',
        status: 'success',
        position: { x: 0, y: 0 },
        result: { id: 'artifact-edit-1', type: 'image', taskKind: 'image_edit', url: 'data:image/svg+xml,1', createdAt: 10 },
      } as never
      const first = await adoptGenerationNode(editNode, { placement: { kind: 'append' }, ports })
      const second = await adoptGenerationNode(editNode, { placement: { kind: 'append' }, ports })
      expect(first).toMatchObject({ status: 'applied', replayed: false })
      expect(second).toMatchObject({ status: 'applied', replayed: true })
      expect(tracked).toEqual([
        { eventName: 'timeline.adopted', props: { capability: 'image-edit', source: 'canvas' } },
      ])
    } finally {
      ;(globalThis as { window?: unknown }).window = previousWindow
    }
  })

  it('aborts before commit when timeline revision/fps drifts during async clip preparation', async () => {
    const initial = createDefaultTimeline()
    const drifted = loadTimeline({ ...initial, fps: 24 }).timeline
    let reads = 0
    let commits = 0
    const nodes = [{
      id: 'drift-node', kind: 'image', title: '漂移镜', status: 'success', shotIndex: 1,
      position: { x: 0, y: 0 }, result: { id: 'drift-art', type: 'image', url: 'data:image/svg+xml,ok', createdAt: 1 },
    }] as never
    const result = await adoptStoryboardBatch({
      units: [{ nodeId: 'drift-node', shotIndex: 1, role: 'still' }],
      readNodes: () => nodes,
      ports: {
        readTimeline: () => (++reads >= 2 ? drifted : initial),
        commitTimeline: () => { commits += 1 },
        restoreTimeline: () => true,
      },
    })
    expect(result.status).toBe('stale')
    expect(commits).toBe(0)
  })

  it('aborts before commit when a participating node artifact version changes during async clip preparation', async () => {
    const live = createDefaultTimeline()
    let nodeReads = 0
    let commits = 0
    const nodesV1 = [{
      id: 'ver-node', kind: 'image', title: '换版镜', status: 'success', shotIndex: 1,
      position: { x: 0, y: 0 }, result: { id: 'ver-art', type: 'image', url: 'data:image/svg+xml,v1', createdAt: 1 },
    }] as never
    const nodesV2 = [{
      id: 'ver-node', kind: 'image', title: '换版镜', status: 'success', shotIndex: 1,
      position: { x: 0, y: 0 }, result: { id: 'ver-art', type: 'image', url: 'data:image/svg+xml,v2', createdAt: 2 },
    }] as never
    const result = await adoptStoryboardBatch({
      units: [{ nodeId: 'ver-node', shotIndex: 1, role: 'still' }],
      readNodes: () => (++nodeReads >= 2 ? nodesV2 : nodesV1),
      ports: {
        readTimeline: () => live,
        commitTimeline: () => { commits += 1 },
        restoreTimeline: () => true,
      },
    })
    expect(result).toMatchObject({ status: 'needs_attention', reason: 'artifact_version_changed' })
    expect(commits).toBe(0)
  })
})
