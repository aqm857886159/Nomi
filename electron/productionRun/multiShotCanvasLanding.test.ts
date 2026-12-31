import { describe, expect, it, vi } from 'vitest'
import { plannedInputFromCandidate } from '../shared/canvas/materializeShotCandidate'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../shared/canvas/plannedNodeMeta'
import { buildAgentModelEntries } from '../../src/workbench/generationCanvas/agent/availableModels'
import { ASPECT_EXPLICIT_META_KEY } from '../shared/canvas/aspectExplicit'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildMaterializeShotsPayload, canvasLandingOperationId, landCanvasForRun, materializeShotsSignature } from './multiShotCanvasLanding'
import { artifactFromMaterializationReceipt } from './productionGenerationMaterialization'
import { filmCosts } from '../../src/workbench/generationCanvas/spend/filmCost'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import type { ProductionRun, ProductionJob, ProductionGenerationShot, ProductionArtifact } from './productionRunTypes'

// P4 S5 — 从 Run 投影出 materialize-shots 载荷（确认即落只投占位；打开项目补齐带上已完成 result）。

const NOW = '2026-08-25T00:00:00.000Z'

function shot(shotId: string, extra: Partial<ProductionGenerationShot> = {}): ProductionGenerationShot {
  return {
    shotId,
    candidate: { candidateId: shotId, revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'video', mode: 't2v', prompt: `画面 ${shotId}`, parameters: {}, references: [] },
    updatedAt: NOW, ...extra,
  }
}

function run(shots: ProductionGenerationShot[], jobs: ProductionJob[] = [], artifacts: ProductionArtifact[] = []): ProductionRun {
  return {
    schemaVersion: 1, runId: 'run-1', projectId: 'proj-1', revision: 1, status: 'running', stageId: 'generate',
    playbook: { name: 'generation.single-shot', version: '1.0.0' }, origin: { host: 'semantic-mcp' },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 100, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 }, planVersion: 1, snapshotCursor: 0,
    stages: [], gates: [], jobs, artifacts,
    generationPlan: { operationId: 'run-1', state: 'submitted', candidate: shots[0].candidate, shots, updatedAt: NOW },
    createdAt: NOW, updatedAt: NOW, brief: { goal: '雨夜便利店' },
  }
}

describe('buildMaterializeShotsPayload · 锚种类与锚依赖（PR-0）', () => {
  it('信封上的 anchorKind / anchorIds 原样进载荷；没有就不带键（老 Run 载荷逐字节不变）', () => {
    const payload = buildMaterializeShotsPayload(run([
      shot('a1', { role: 'anchor', anchorKind: 'prop' }),
      shot('a2', { role: 'anchor' }),
      shot('s1', { role: 'shot', anchorIds: ['a1'] }),
      shot('s2', { role: 'shot' }),
    ]), { projectRoot: '/tmp/x' })!
    const byId = new Map(payload.shots.map((entry) => [entry.shotId, entry]))
    expect(byId.get('a1')).toMatchObject({ anchorKind: 'prop' })
    expect(byId.get('s1')).toMatchObject({ anchorIds: ['a1'] })
    expect('anchorKind' in byId.get('a2')!).toBe(false)
    expect('anchorIds' in byId.get('s2')!).toBe(false)
    expect('anchorIds' in byId.get('a1')!).toBe(false)
  })
})

describe('buildMaterializeShotsPayload', () => {
  it('lands a derived ratio without turning it into an explicit choice', () => {
    const entries = buildModelEntryIndex(buildAgentModelEntries([
      { value: 'magi-2', label: 'MAGI-2', vendor: 'apimart', meta: { archetypeId: 'magi-2' } },
    ]))
    for (const explicit of [false, true]) {
      const item = shot('video')
      const candidate = { ...item.candidate, modelId: 'magi-2', mode: 'image_to_video', modeId: 'i2v',
        parameters: { aspect_ratio: '1:1' }, ...(!explicit ? { derivedVideoAspectKey: 'aspect_ratio' } : {}) }
      const payload = buildMaterializeShotsPayload(run([{ ...item, candidate }]), { projectRoot: null })!
      const input = plannedInputFromCandidate(payload.shots[0]!.candidate)!
      const meta = buildPlannedNodeMeta(input, entries)!
      expect(meta.aspect_ratio).toBe('1:1')
      expect(meta[ASPECT_EXPLICIT_META_KEY]).toBe(explicit ? true : undefined)
    }
  })

  it('投影完整草稿，included 仅决定付费批次；未生成时无 result', () => {
    const r = run([
      shot('a1', { role: 'anchor' }),
      shot('s1', { role: 'shot' }),
      shot('s2', { role: 'shot', included: false }), // 未纳入当前批次，草稿仍可见
    ])
    const payload = buildMaterializeShotsPayload(r, { projectRoot: '/tmp/x', planName: '雨夜便利店' })
    expect(payload).not.toBeNull()
    expect(payload!.shots.map((s) => s.shotId)).toEqual(['a1', 's1', 's2'])
    expect(payload!.shots.every((s) => s.results === undefined)).toBe(true)
    expect(payload!.materializationOperationId).toBe(canvasLandingOperationId('run-1'))
    expect(payload!.planName).toBe('雨夜便利店')
    // 组名由渲染层按 i18n 拼；主进程不再发任何面向用户的文案（英文用户不该看到中文组名）。
    expect(payload).not.toHaveProperty('groupName')
    // anchor → image kind + referenceSheet 语义（role）；镜 → video。
    expect(payload!.shots.find((s) => s.shotId === 'a1')?.kind).toBe('image')
    expect(payload!.shots.find((s) => s.shotId === 's1')?.kind).toBe('video')
  })

  it('已完成镜（ready + 本地 artifact）带上 nomi-local:// result（补齐回填）', () => {
    // createArtifactProjection 会 resolveOwnedArtifactFile 校验文件真实存在（拒越界/符号链接）→ 写真文件。
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-s5-landing-'))
    const rel = '.nomi/runs/run-1/shot-s1.mp4'
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), 'fake-mp4')
    const jobs: ProductionJob[] = [{ jobId: 'job-s1', stageId: 'generate', status: 'ready', attempt: 1, provider: 'apimart', model: 'video', idempotencyKey: 'k', metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW }]
    const artifacts: ProductionArtifact[] = [{ artifactId: 'art-1', stageId: 'generate', jobId: 'job-s1', kind: 'video', status: 'ready', version: 1, projectRelativePath: rel, width: 1920, height: 1080, createdAt: NOW }]
    const r = run([shot('s1', { role: 'shot' })], jobs, artifacts)
    const payload = buildMaterializeShotsPayload(r, { projectRoot })
    const s1 = payload!.shots.find((s) => s.shotId === 's1')
    expect(s1?.results?.[0]?.url.startsWith('nomi-local://')).toBe(true)
    expect(s1?.results?.[0]?.type).toBe('video')
    expect(s1?.mediaDimensions).toEqual({ width: 1920, height: 1080 })
    fs.rmSync(projectRoot, { recursive: true, force: true })
  })

  it('单镜 semantic plan 没有 shots[] 时仍投影一个真实图片占位', () => {
    expect(buildMaterializeShotsPayload(run([shot('s1', { included: false })]), { projectRoot: '/tmp/x' })?.shots).toHaveLength(1)
    const catCandidate = { ...shot('cat').candidate, mode: 'text_to_image', prompt: '一只可爱的橘色小猫头像' }
    const noShots = run([shot('cat', { candidate: catCandidate })])
    noShots.generationPlan = { ...noShots.generationPlan!, shots: undefined }
    const payload = buildMaterializeShotsPayload(noShots, { projectRoot: '/tmp/x' })
    expect(payload?.shots).toHaveLength(1)
    expect(payload?.shots[0]).toMatchObject({ shotId: 'cat', kind: 'image', title: '一只可爱的橘色小猫头像' })
  })

  // 2026-09-22 下午用户拍板：报价卡上的 × **只收回这一次出价**（「节点和草稿都留着」）。
  // 计划回到 `draft` / 未 present（`cardHidden`），所以落地这一侧一个字不变——占位照旧在画布上，
  // 用户说一句「还是生成吧」就能对同一份草稿重新出价。
  //
  // 当天上午那一版把 × 落成 `cancelled + cancelReason:"declined"`，并在这里加了一条「不投影」。
  // 它在 33 镜的计划上说不通：卡上只摆 3 镜，× 终结整份计划，另外 30 个占位成了孤儿。已随裁决删。
  it('× 收回出价之后计划回到未 present 的 draft：占位照旧投影，一个不少', () => {
    const multi = run([shot('s1'), shot('s2')])
    multi.generationPlan = { ...multi.generationPlan!, state: 'draft', presentations: [{ shotIds: ['s1', 's2'], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: 'user_closed' } }] }
    expect(buildMaterializeShotsPayload(multi, { projectRoot: '/tmp/x' })?.shots).toHaveLength(2)
    const single = run([shot('cat')])
    single.generationPlan = { ...single.generationPlan!, shots: undefined, state: 'draft', presentations: [{ shotIds: ['cat'], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: 'user_closed' } }] }
    expect(buildMaterializeShotsPayload(single, { projectRoot: '/tmp/x' })?.shots).toHaveLength(1)
  })

  it('阳性对照：真终态（用户删了这份草稿）照旧投影——落地不看 cancelled，那一格由别处管', () => {
    const cancelled = run([shot('s1')])
    cancelled.generationPlan = { ...cancelled.generationPlan!, state: 'cancelled' }
    expect(buildMaterializeShotsPayload(cancelled, { projectRoot: '/tmp/x' })?.shots).toHaveLength(1)
  })

  it('单镜默认 job 没有 shot metadata 时仍把已物化结果带回同一个占位', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-s5-single-landing-'))
    const rel = '.nomi/runs/run-1/single.png'
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), 'fake-png')
    const catCandidate = { ...shot('cat').candidate, mode: 'text_to_image', prompt: '一只可爱的橘色小猫头像' }
    const single = run([shot('cat', { candidate: catCandidate })])
    single.generationPlan = { ...single.generationPlan!, shots: undefined }
    single.jobs = [{ jobId: 'job-single', stageId: 'generate', status: 'ready', attempt: 1, provider: 'apimart', model: 'image', idempotencyKey: 'k', createdAt: NOW, updatedAt: NOW }]
    single.artifacts = [{ artifactId: 'art-single', stageId: 'generate', jobId: 'job-single', kind: 'image', status: 'ready', version: 1, projectRelativePath: rel, createdAt: NOW }]

    const payload = buildMaterializeShotsPayload(single, { projectRoot })
    expect(payload?.shots[0]?.shotId).toBe('cat')
    expect(payload?.shots[0]?.results?.[0]?.url.startsWith('nomi-local://')).toBe(true)
    fs.rmSync(projectRoot, { recursive: true, force: true })
  })
})

// 2026-09-25 用户报：Agent 付费卡建出的视频镜头一直转圈，视频其实早就出好了。
// 根因之一是「一镜在生成中」有两个 owner：节点自己的运行记录（普通生成）与渲染层另轮询的 Run 快照（制作）。
// 现在制作的运行状态也由这条投影写进节点的运行记录——投影必须把每一镜的真实段带过去。
describe('落地线带上参考（D2 第③步：发出读节点，参考必须落到节点上）', () => {
  const pinned = (assetId: string, role?: 'reference' | 'first_frame') => ({ assetId, contentHash: `h-${assetId}`, version: 1, kind: 'image' as const, ...(role ? { role } : {}) })
  const withRefs = run([shot('s1', { candidate: { ...shot('s1').candidate, references: [pinned('a1', 'first_frame'), pinned('gone'), pinned('a2')] } })])

  it('宿主解析得出的参考按原顺序过线，只带地址 / 种类 / 用途，身份不过线', () => {
    const resolve = vi.fn((_projectId: string, reference: { assetId: string }) => (reference.assetId === 'gone' ? undefined : `nomi-local://asset/proj-1/${reference.assetId}.png`))
    const payload = buildMaterializeShotsPayload(withRefs, { projectRoot: null, resolveReferenceUrl: resolve })
    expect(payload!.shots[0]!.candidate!.references).toEqual([
      { url: 'nomi-local://asset/proj-1/a1.png', kind: 'image', role: 'first_frame' },
      { url: 'nomi-local://asset/proj-1/a2.png', kind: 'image' },
    ])
    expect(resolve).toHaveBeenCalledWith('proj-1', expect.objectContaining({ assetId: 'a1' }))
    expect(JSON.stringify(payload)).not.toContain('h-a1')
  })

  it('解析口抛错（钉住的版本对不上）只丢那一条，不让整份落地失败', () => {
    const payload = buildMaterializeShotsPayload(withRefs, { projectRoot: null, resolveReferenceUrl: (_projectId, reference) => {
      if (reference.assetId === 'a2') throw new Error('storyboard_reference_asset_unavailable')
      return `u-${reference.assetId}`
    } })
    expect(payload!.shots[0]!.candidate!.references?.map((reference) => reference.url)).toEqual(['u-a1', 'u-gone'])
  })

  it('没给解析口 → 参考一条都不过线（不猜地址）', () => {
    expect(buildMaterializeShotsPayload(withRefs, { projectRoot: null })!.shots[0]!.candidate).not.toHaveProperty('references')
  })
})

describe('buildMaterializeShotsPayload projects each shot\'s run state onto its node', () => {
  const job = (shotId: string, status: ProductionJob['status'], extra: Partial<ProductionJob> = {}): ProductionJob => ({
    jobId: `job-${shotId}`, stageId: 'generate', status, attempt: 1, provider: 'apimart', model: 'kling-v3', taskKind: 'text_to_video', idempotencyKey: `k-${shotId}`,
    metadata: { shotId }, createdAt: NOW, updatedAt: NOW, ...extra,
  })

  it('供应商受理后还在等结论的镜 → running（节点显示普通生成那张等待画面，不是另一套）', () => {
    const payload = buildMaterializeShotsPayload(run([shot('s1'), shot('s2')], [job('s1', 'polling')]), { projectRoot: null })
    const s1 = payload!.shots.find((s) => s.shotId === 's1')
    expect(s1?.generation).toEqual({ state: 'running', runRecordId: 'production-job-s1', startedAt: Date.parse(NOW) })
    // 还没派发的镜不是「生成中」（禁假进度）。
    expect(payload!.shots.find((s) => s.shotId === 's2')?.generation).toEqual({ state: 'ended' })
  })

  it('供应商拒了的镜 → failed（带人话原因，节点显示普通生成那张失败卡）；批次停下时没开拍的镜 → ended（已停小标另管）', () => {
    // 「为什么停」只读 Run 在停下那一刻记下的事实（run.stop），不再由某个 job 的错因码决定。
    const halted = { ...run([shot('s1'), shot('s2')], [
      job('s1', 'needs_attention', { errorCode: 'provider_task_failed', errorMessage: '供应商拒绝了这次生成' }),
      job('s2', 'authorized'),
    ]), status: 'needs_attention' as const, stop: { reason: 'consent_expired' as const, at: NOW } }
    const payload = buildMaterializeShotsPayload(halted, { projectRoot: null })
    expect(payload!.shots.find((s) => s.shotId === 's1')?.generation)
      .toEqual({ state: 'failed', runRecordId: 'production-job-s1', startedAt: Date.parse(NOW), message: '供应商拒绝了这次生成' })
    expect(payload!.shots.find((s) => s.shotId === 's2')?.generation).toEqual({ state: 'ended' })
  })

  it('出片落盘的镜 → 带 result、不带 generation；result 用素材库的永久地址，不是 5 分钟过期的签名预览链', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-landing-asset-url-'))
    const rel = 'assets/generated/materialized/video-abc.mp4'
    const poster = 'assets/generated/materialized/video-abc-poster.png'
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), 'fake-mp4')
    fs.writeFileSync(path.join(projectRoot, poster), 'fake-png')
    try {
      const artifacts = [artifactFromMaterializationReceipt({ artifactId: 'art-1', kind: 'video', contentHash: 'hash', projectRelativePath: rel, thumbnailRelativePath: poster, width: 1600, height: 900, durationSeconds: 8.04 }, 'job-s1', NOW)]
      const payload = buildMaterializeShotsPayload(run([shot('s1')], [job('s1', 'ready')], artifacts), { projectRoot })
      const s1 = payload!.shots[0]
      expect(s1.generation).toBeUndefined()
      expect(s1.results?.[0]).toEqual({
        id: 'production-job-s1', type: 'video',
        // 视频节点的 url 是**视频本身**，封面走 thumbnailUrl（以前两者都指向封面，而且 5 分钟后失效）。
        url: `nomi-local://asset/proj-1/${rel}`,
        thumbnailUrl: `nomi-local://asset/proj-1/${poster}`,
        // 落盘时量到的长度：放进剪辑节点、时间轴才是真实长度。
        durationSeconds: 8.04,
        // 哪一家出的；没有点头那道门的老记录不写价。
        provenance: { provider: 'apimart', modelKey: 'kling-v3', timestamp: Date.parse(NOW) },
        createdAt: Date.parse(NOW),
      })
      expect(s1.mediaDimensions).toEqual({ width: 1600, height: 900 })
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  // 外部宿主替他点头的那条路不经画布的键。以前落到卡上的这一条没写是花钱出的，整条片子「一共花了」就把它漏掉了。
  it('外部宿主点头拍的镜：算花钱出的，记信封里冻住的价；当时估不出的留空；一次出两份只算一笔', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-landing-agreed-'))
    try {
      const file = (shotId: string, index: number): ProductionArtifact => {
        const rel = `assets/generated/materialized/${shotId}-${index}.mp4`
        fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
        fs.writeFileSync(path.join(projectRoot, rel), rel)
        return { artifactId: `art-${shotId}-${index}`, stageId: 'generate', jobId: `job-${shotId}`, kind: 'video', status: 'ready', version: 1, projectRelativePath: rel, createdAt: NOW }
      }
      const paid = (shotId: string) => job(shotId, 'ready', { providerTaskId: `task-${shotId}`, authorizationDigest: 'digest' })
      const external = run([shot('s1'), shot('s2')], [paid('s1'), paid('s2')], [file('s1', 1), file('s1', 2), file('s2', 1)])
      external.gates = [{ gateId: 'g', scope: 'budget_envelope', status: 'approved', authorizationDigest: 'digest', authorizationEnvelope: { jobs: [
        { jobId: 'job-s1', price: { currency: 'CNY', maximum: 6 } }, { jobId: 'job-s2', price: { currency: 'CNY', maximum: null } },
      ] } }] as unknown as ProductionRun['gates']
      const landed = buildMaterializeShotsPayload(external, { projectRoot })!.shots.map(({ results }) => results!)
      const card = { vendorKey: 'apimart', price: null }
      const film = landed.map((results) => ({ card, node: { id: 'n', kind: 'video', title: '', position: { x: 0, y: 0 }, result: results.at(-1), history: results } as GenerationCanvasNode }))
      expect(filmCosts(film).map(({ now, earlier }) => [now, earlier])).toMatchObject([
        [[{ vendorKey: 'apimart', price: { credits: 6 }, charged: false }], []],
        [[{ vendorKey: 'apimart', price: null, charged: false }], []],
      ])
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it('单镜计划（没有 shots[]）同一条规则：受理后 → running', () => {
    const single = run([shot('cat')], [job('ignored', 'polling', { metadata: {} })])
    single.generationPlan = { ...single.generationPlan!, candidate: shot('cat').candidate, shots: undefined }
    const payload = buildMaterializeShotsPayload(single, { projectRoot: null })
    expect(payload!.shots[0].generation).toMatchObject({ state: 'running', runRecordId: 'production-job-ignored' })
  })

  // 一次出 N 张（张数 1–4）：这一镜那笔作业账上有几份产物，投给画布的就有几份，按落账顺序，都挂这笔作业的运行记录号。
  // 以前这里 `find` 第一份：付 N 张、画布上只落 1 张。设计卡 docs/plan/2026-11-09-multi-result-landing.md ★9 第 3 条。
  it.each([1, 2, 4])('一镜 %i 份产物：results 有 N 份（号由运行记录号派生、第 k 份加 -k），运行记录号 = 这笔作业的，同一份账投两次一模一样', (count) => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-landing-multi-'))
    try {
      const artifacts: ProductionArtifact[] = Array.from({ length: count }, (_, index) => {
        const rel = `assets/generated/materialized/image-${index + 1}.png`
        fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
        fs.writeFileSync(path.join(projectRoot, rel), `png-${index + 1}`)
        return { artifactId: `art-${index + 1}`, stageId: 'generate', jobId: 'job-s1', kind: 'image', status: 'ready', version: 1, projectRelativePath: rel, createdAt: NOW }
      })
      const imageShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'image', mode: 'text_to_image' } })
      const project = () => buildMaterializeShotsPayload(run([imageShot], [job('s1', 'ready', { model: 'gpt-image-2', taskKind: 'text_to_image' })], artifacts), { projectRoot })!.shots[0]!
      const s1 = project()
      expect(s1.generation).toBeUndefined()
      expect(s1.runRecordId).toBe('production-job-s1')
      expect(s1.results?.map((result) => result.id)).toEqual(Array.from({ length: count }, (_, index) => index === 0 ? 'production-job-s1' : `production-job-s1-${index + 1}`))
      expect(s1.results?.map((result) => result.url)).toEqual(Array.from({ length: count }, (_, index) => `nomi-local://asset/proj-1/assets/generated/materialized/image-${index + 1}.png`))
      expect(project()).toEqual(s1)
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  // 「这一镜在不在画布上」只有画布文档说了算；Run 的 canvasDetached 只是一次上报留下的记录，它可能是错的
  // （S1-5：切项目被误报成删除）或过时的（删了又 ⌘Z 撤回来）。所以记了 detached 的镜**照样投影，但只许动已有节点**：
  // 节点真的不在 → 渲染层什么都不建（撤销事实优先，不复活）；节点还在 → 它拿到真实状态 / 结果，并回报绑定把记录纠正过来。
  it('用户删掉的镜（canvasDetached）只投影成「只动已有节点」：补齐 / 跟随都不把它复活，节点还在则对上真实状态', () => {
    const payload = buildMaterializeShotsPayload(run([shot('s1'), shot('s2', { canvasDetached: true })]), { projectRoot: null })
    expect(payload!.shots.map((s) => [s.shotId, s.existingOnly ?? false])).toEqual([['s1', false], ['s2', true]])
    const allDetached = buildMaterializeShotsPayload(run([shot('s1', { canvasDetached: true })]), { projectRoot: null })
    expect(allDetached!.shots.map((s) => [s.shotId, s.existingOnly])).toEqual([['s1', true]])
  })

  it('reported case (S1-5): 被误记 detached 的镜，供应商出完图、job 已 adopted —— 投影带上结果，节点还在就落得下', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-s15-detached-result-'))
    const rel = 'assets/generated/materialized/fixture.jpg'
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), 'fake-jpg')
    try {
      const jobs: ProductionJob[] = [{ jobId: 'job-s1', stageId: 'generate', status: 'adopted', attempt: 1, provider: 'apimart', model: 'image', idempotencyKey: 'k', metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW }]
      const artifacts: ProductionArtifact[] = [{ artifactId: 'art-1', stageId: 'generate', jobId: 'job-s1', kind: 'image', status: 'ready', version: 1, projectRelativePath: rel, createdAt: NOW }]
      const imageShot = shot('s1', { canvasDetached: true, candidate: { ...shot('s1').candidate, modelId: 'image', mode: 'text_to_image' } })
      const stuck = { ...run([imageShot], jobs, artifacts), status: 'needs_attention' as const }
      const s1 = buildMaterializeShotsPayload(stuck, { projectRoot })!.shots[0]
      expect(s1).toMatchObject({ shotId: 's1', existingOnly: true })
      expect(s1.results?.[0]?.url).toBe(`nomi-local://asset/proj-1/${rel}`)
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it('class: 单镜计划（没有 shots[]）被记 detached 也同一条规则——投影它的候选，只动已有节点', () => {
    const single = run([shot('cat')])
    single.generationPlan = { ...single.generationPlan!, shots: undefined, canvasDetached: true }
    const payload = buildMaterializeShotsPayload(single, { projectRoot: null })
    expect(payload!.shots.map((s) => [s.shotId, s.existingOnly])).toEqual([['cat', true]])
  })

  it('指纹只看「绑到哪 / 结果是哪个 / 运行态」：同一份状态重投影指纹不变，状态一变指纹就变', () => {
    const polling = buildMaterializeShotsPayload(run([shot('s1')], [job('s1', 'polling')]), { projectRoot: null })!
    const pollingAgain = buildMaterializeShotsPayload(run([shot('s1')], [job('s1', 'polling', { lastPollAt: '2026-08-25T00:05:00.000Z' })]), { projectRoot: null })!
    const failed = buildMaterializeShotsPayload(run([shot('s1')], [job('s1', 'needs_attention', { errorCode: 'provider_task_failed' })]), { projectRoot: null })!
    expect(materializeShotsSignature(pollingAgain)).toBe(materializeShotsSignature(polling))
    expect(materializeShotsSignature(failed)).not.toBe(materializeShotsSignature(polling))
  })
})

describe('landCanvasForRun lifecycle guard', () => {
  it('does not touch the renderer when an observer has become stale', async () => {
    const requestRenderer = vi.fn()
    const bindShotNodes = vi.fn()
    const result = await landCanvasForRun(run([shot('s1')]), {
      requestRenderer,
      bindShotNodes,
      projectRoot: null,
      isCurrent: () => false,
    })
    expect(result).toBe(false)
    expect(requestRenderer).not.toHaveBeenCalled()
    expect(bindShotNodes).not.toHaveBeenCalled()
  })

  it('does not persist a stale node binding after the renderer response', async () => {
    let current = true
    const requestRenderer = vi.fn(async () => {
      current = false
      return { bindings: [{ shotId: 's1', nodeId: 'node-1' }] }
    })
    const bindShotNodes = vi.fn()
    const result = await landCanvasForRun(run([shot('s1')]), {
      requestRenderer,
      bindShotNodes,
      projectRoot: null,
      isCurrent: () => current,
    })
    expect(result).toBe(false)
    expect(bindShotNodes).not.toHaveBeenCalled()
  })
})

describe('buildMaterializeShotsPayload · cross-kind isolation (#160)', () => {
  function writeArtifactFile(projectRoot: string, rel: string, body = 'media'): void {
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), body)
  }

  it.each(['with-task-kind', 'legacy-no-task-kind'] as const)(
    'old image artifact on a video shot does not attach results or mark it done (%s)',
    (variant) => {
      const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-kind-img-to-vid-'))
      const rel = 'assets/generated/materialized/old-still.png'
      writeArtifactFile(projectRoot, rel, 'fake-png')
      try {
        const videoShot = shot('s1', { candidate: { ...shot('s1').candidate, mode: 'text_to_video' } })
        const jobs: ProductionJob[] = [{
          jobId: 'job-img', stageId: 'generate', status: 'ready', attempt: 1,
          provider: 'apimart', model: 'image', idempotencyKey: 'k-img',
          ...(variant === 'with-task-kind' ? { taskKind: 'text_to_image' } : {}),
          metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
        }]
        const artifacts: ProductionArtifact[] = [{
          artifactId: 'art-img', stageId: 'generate', jobId: 'job-img',
          kind: 'image', status: 'ready', version: 1, projectRelativePath: rel,
          width: 1024, height: 1024, createdAt: NOW,
        }]
        const payload = buildMaterializeShotsPayload(run([videoShot], jobs, artifacts), { projectRoot })!
        const projected = payload.shots[0]!
        expect(projected.kind).toBe('video')
        expect(projected.results).toBeUndefined()
        expect(projected.runRecordId).toBeUndefined()
        expect(projected.mediaDimensions).toBeUndefined()
        expect(projected.generation).toEqual({ state: 'ended' })
      } finally {
        fs.rmSync(projectRoot, { recursive: true, force: true })
      }
    },
  )

  it('reverse: old video artifact on an image shot does not attach results', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-kind-vid-to-img-'))
    const rel = 'assets/generated/materialized/old-clip.mp4'
    writeArtifactFile(projectRoot, rel, 'fake-mp4')
    try {
      const imageShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'image', mode: 'text_to_image' } })
      const jobs: ProductionJob[] = [{
        jobId: 'job-vid', stageId: 'generate', status: 'ready', attempt: 1,
        provider: 'apimart', model: 'video', idempotencyKey: 'k-vid', taskKind: 'text_to_video',
        metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
      }]
      const artifacts: ProductionArtifact[] = [{
        artifactId: 'art-vid', stageId: 'generate', jobId: 'job-vid',
        kind: 'video', status: 'ready', version: 1, projectRelativePath: rel,
        width: 1920, height: 1080, createdAt: NOW,
      }]
      const payload = buildMaterializeShotsPayload(run([imageShot], jobs, artifacts), { projectRoot })!
      const projected = payload.shots[0]!
      expect(projected.kind).toBe('image')
      expect(projected.results).toBeUndefined()
      expect(projected.runRecordId).toBeUndefined()
      expect(projected.generation).toEqual({ state: 'ended' })
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it('keeps both image and video job results isolated by (shotId, kind) across kind switches', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-kind-both-'))
    const imgRel = 'assets/generated/materialized/s1.png'
    const vidRel = 'assets/generated/materialized/s1.mp4'
    writeArtifactFile(projectRoot, imgRel, 'fake-png')
    writeArtifactFile(projectRoot, vidRel, 'fake-mp4')
    try {
      const jobs: ProductionJob[] = [
        { jobId: 'job-img', stageId: 'generate', status: 'ready', attempt: 1, provider: 'apimart', model: 'image', idempotencyKey: 'k-1', taskKind: 'text_to_image', metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW },
        { jobId: 'job-vid', stageId: 'generate', status: 'ready', attempt: 2, provider: 'apimart', model: 'video', idempotencyKey: 'k-2', taskKind: 'text_to_video', metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW },
      ]
      const artifacts: ProductionArtifact[] = [
        { artifactId: 'art-img', stageId: 'generate', jobId: 'job-img', kind: 'image', status: 'ready', version: 1, projectRelativePath: imgRel, createdAt: NOW },
        { artifactId: 'art-vid', stageId: 'generate', jobId: 'job-vid', kind: 'video', status: 'ready', version: 1, projectRelativePath: vidRel, createdAt: NOW },
      ]
      const asVideo = buildMaterializeShotsPayload(run([shot('s1', { candidate: { ...shot('s1').candidate, mode: 'text_to_video' } })], jobs, artifacts), { projectRoot })!
      expect(asVideo.shots[0]!.runRecordId).toBe('production-job-vid')
      expect(asVideo.shots[0]!.results?.map((item) => item.type)).toEqual(['video'])

      const asImage = buildMaterializeShotsPayload(run([shot('s1', { candidate: { ...shot('s1').candidate, mode: 'text_to_image' } })], jobs, artifacts), { projectRoot })!
      expect(asImage.shots[0]!.runRecordId).toBe('production-job-img')
      expect(asImage.shots[0]!.results?.map((item) => item.type)).toEqual(['image'])
      expect(materializeShotsSignature(asVideo)).not.toBe(materializeShotsSignature(asImage))
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it('does not leak an old image failure onto a video shot, while projecting a video failure normally', () => {
    const videoShot = shot('s1', { candidate: { ...shot('s1').candidate, mode: 'text_to_video' } })
    const failedImgJob: ProductionJob = {
      jobId: 'job-img-fail', stageId: 'generate', status: 'needs_attention', attempt: 1,
      provider: 'apimart', model: 'image', idempotencyKey: 'k-1', taskKind: 'text_to_image',
      errorCode: 'provider_task_failed', errorMessage: 'image failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    const afterSwitch = buildMaterializeShotsPayload(run([videoShot], [failedImgJob]), { projectRoot: null })!
    expect(afterSwitch.shots[0]!.generation).toEqual({ state: 'ended' })

    const failedVidJob: ProductionJob = {
      jobId: 'job-vid-fail', stageId: 'generate', status: 'needs_attention', attempt: 2,
      provider: 'apimart', model: 'video', idempotencyKey: 'k-2', taskKind: 'text_to_video',
      errorCode: 'provider_task_failed', errorMessage: 'video failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    const afterVideoFail = buildMaterializeShotsPayload(run([videoShot], [failedImgJob, failedVidJob]), { projectRoot: null })!
    expect(afterVideoFail.shots[0]!.generation).toMatchObject({ state: 'failed', runRecordId: 'production-job-vid-fail', message: 'video failed' })
  })

  it('preserves each kind failure independently when image and video jobs fail sequentially (both directions)', () => {
    const imageShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'image', mode: 'text_to_image' } })
    const videoShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'video', mode: 'text_to_video' } })

    const imgFirst: ProductionJob[] = [
      {
        jobId: 'job-img-fail', stageId: 'generate', status: 'needs_attention', attempt: 1,
        provider: 'apimart', model: 'image', idempotencyKey: 'k-1', taskKind: 'text_to_image',
        errorCode: 'provider_task_failed', errorMessage: 'image failed',
        metadata: { shotId: 's1' }, createdAt: '2026-08-25T00:00:00.000Z', updatedAt: NOW,
      },
      {
        jobId: 'job-vid-fail', stageId: 'generate', status: 'needs_attention', attempt: 2,
        provider: 'apimart', model: 'video', idempotencyKey: 'k-2', taskKind: 'text_to_video',
        errorCode: 'provider_task_failed', errorMessage: 'video failed',
        metadata: { shotId: 's1' }, createdAt: '2026-08-25T00:01:00.000Z', updatedAt: NOW,
      },
    ]
    const backToImage = buildMaterializeShotsPayload(run([imageShot], imgFirst), { projectRoot: null })!
    expect(backToImage.shots[0]!.generation).toMatchObject({ state: 'failed', runRecordId: 'production-job-img-fail', message: 'image failed' })
    const asVideo = buildMaterializeShotsPayload(run([videoShot], imgFirst), { projectRoot: null })!
    expect(asVideo.shots[0]!.generation).toMatchObject({ state: 'failed', runRecordId: 'production-job-vid-fail', message: 'video failed' })

    const vidFirst: ProductionJob[] = [
      { ...imgFirst[1]!, attempt: 1, createdAt: '2026-08-25T00:00:00.000Z' },
      { ...imgFirst[0]!, attempt: 2, createdAt: '2026-08-25T00:01:00.000Z' },
    ]
    const backToVideo = buildMaterializeShotsPayload(run([videoShot], vidFirst), { projectRoot: null })!
    expect(backToVideo.shots[0]!.generation).toMatchObject({ state: 'failed', runRecordId: 'production-job-vid-fail', message: 'video failed' })
    const asImage = buildMaterializeShotsPayload(run([imageShot], vidFirst), { projectRoot: null })!
    expect(asImage.shots[0]!.generation).toMatchObject({ state: 'failed', runRecordId: 'production-job-img-fail', message: 'image failed' })
  })

  it('does not let a legacy failure missing taskKind from an image node mark a video node as error (and reverse)', () => {
    const nodeKinds = new Map<string, 'image' | 'video'>([
      ['node-img-1', 'image'],
      ['node-vid-1', 'video'],
    ])
    const resolveNodeKind = (nodeId: string) => nodeKinds.get(nodeId)

    const legacyImgFail: ProductionJob = {
      jobId: 'job-legacy-img-fail', stageId: 'generate', status: 'needs_attention', attempt: 1,
      provider: 'apimart', model: 'custom-legacy-model', idempotencyKey: 'k-legacy-img',
      nodeId: 'node-img-1', errorCode: 'provider_task_failed', errorMessage: 'legacy image failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    const videoShot = shot('s1', { nodeId: 'node-vid-1', candidate: { ...shot('s1').candidate, mode: 'text_to_video' } })
    const imageShot = shot('s1', { nodeId: 'node-img-1', candidate: { ...shot('s1').candidate, modelId: 'image', mode: 'text_to_image' } })

    // With node kind resolver: image legacy failure never marks video node as error, but preserves same-kind image failure.
    expect(buildMaterializeShotsPayload(run([videoShot], [legacyImgFail]), { projectRoot: null, resolveNodeKind })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    expect(buildMaterializeShotsPayload(run([imageShot], [legacyImgFail]), { projectRoot: null, resolveNodeKind })!.shots[0]!.generation)
      .toMatchObject({ state: 'failed', runRecordId: 'production-job-legacy-img-fail', message: 'legacy image failed' })

    // Even without resolveNodeKind: unknown-kind or node-mismatched legacy failure never contaminates video node.
    expect(buildMaterializeShotsPayload(run([videoShot], [legacyImgFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    const legacyImgModelFail: ProductionJob = { ...legacyImgFail, jobId: 'job-legacy-img-model', model: 'image', nodeId: undefined }
    expect(buildMaterializeShotsPayload(run([videoShot], [legacyImgModelFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })

    // Reverse (video -> image): legacy video failure never marks image node as error, while preserving same-kind video failure.
    const legacyVidFail: ProductionJob = {
      jobId: 'job-legacy-vid-fail', stageId: 'generate', status: 'needs_attention', attempt: 1,
      provider: 'apimart', model: 'custom-legacy-model', idempotencyKey: 'k-legacy-vid',
      nodeId: 'node-vid-1', errorCode: 'provider_task_failed', errorMessage: 'legacy video failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    expect(buildMaterializeShotsPayload(run([imageShot], [legacyVidFail]), { projectRoot: null, resolveNodeKind })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    expect(buildMaterializeShotsPayload(run([videoShot], [legacyVidFail]), { projectRoot: null, resolveNodeKind })!.shots[0]!.generation)
      .toMatchObject({ state: 'failed', runRecordId: 'production-job-legacy-vid-fail', message: 'legacy video failed' })
    expect(buildMaterializeShotsPayload(run([imageShot], [legacyVidFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    const legacyVidModelFail: ProductionJob = { ...legacyVidFail, jobId: 'job-legacy-vid-model', model: 'video', nodeId: undefined }
    expect(buildMaterializeShotsPayload(run([imageShot], [legacyVidModelFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
  })

  it('literal "image" / "video" as job.model (not in builtInModeManifest) fails closed and does NOT project failed', () => {
    const imageShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'gpt-image-2', mode: 'text_to_image' } })
    const videoShot = shot('s1', { candidate: { ...shot('s1').candidate, modelId: 'kling-v3', mode: 'text_to_video' } })

    const literalImgFail: ProductionJob = {
      jobId: 'job-literal-img', stageId: 'generate', status: 'needs_attention', attempt: 1,
      provider: 'apimart', model: 'image', idempotencyKey: 'k-lit-img',
      errorCode: 'provider_task_failed', errorMessage: 'literal image model failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    const literalVidFail: ProductionJob = {
      jobId: 'job-literal-vid', stageId: 'generate', status: 'needs_attention', attempt: 1,
      provider: 'apimart', model: 'video', idempotencyKey: 'k-lit-vid',
      errorCode: 'provider_task_failed', errorMessage: 'literal video model failed',
      metadata: { shotId: 's1' }, createdAt: NOW, updatedAt: NOW,
    }
    expect(buildMaterializeShotsPayload(run([imageShot], [literalImgFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    expect(buildMaterializeShotsPayload(run([videoShot], [literalVidFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })

    // Positive control: a real single-kind built-in manifest model infers its kind and projects failed only for that kind.
    const builtInImgFail: ProductionJob = { ...literalImgFail, jobId: 'job-builtin-img', model: 'gpt-image-2' }
    const builtInVidFail: ProductionJob = { ...literalVidFail, jobId: 'job-builtin-vid', model: 'kling-v3' }
    expect(buildMaterializeShotsPayload(run([imageShot], [builtInImgFail]), { projectRoot: null })!.shots[0]!.generation)
      .toMatchObject({ state: 'failed', runRecordId: 'production-job-builtin-img' })
    expect(buildMaterializeShotsPayload(run([videoShot], [builtInImgFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
    expect(buildMaterializeShotsPayload(run([videoShot], [builtInVidFail]), { projectRoot: null })!.shots[0]!.generation)
      .toMatchObject({ state: 'failed', runRecordId: 'production-job-builtin-vid' })
    expect(buildMaterializeShotsPayload(run([imageShot], [builtInVidFail]), { projectRoot: null })!.shots[0]!.generation)
      .toEqual({ state: 'ended' })
  })

  it.each(['ready', 'adopted'] as const)(
    'cross-node legacy %s artifact (job.nodeId !== shot.nodeId, no taskKind) is ignored and does NOT overwrite target node newer failure',
    (legacyStatus) => {
      const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-cross-node-legacy-'))
      const rel = 'assets/generated/materialized/cross-node-old.mp4'
      writeArtifactFile(projectRoot, rel, 'fake-mp4')
      try {
        const videoShot = shot('s1', {
          nodeId: 'node-vid-target',
          candidate: { ...shot('s1').candidate, modelId: 'kling-v3', mode: 'text_to_video' },
        })
        const crossNodeLegacyJob: ProductionJob = {
          jobId: 'job-legacy-other-node', stageId: 'generate', status: legacyStatus, attempt: 1,
          provider: 'apimart', model: 'custom-legacy-model', idempotencyKey: 'k-old',
          nodeId: 'node-img-other',
          metadata: { shotId: 's1' }, createdAt: '2026-08-25T00:00:00.000Z', updatedAt: NOW,
        }
        const newerTargetFailure: ProductionJob = {
          jobId: 'job-target-fail', stageId: 'generate', status: 'needs_attention', attempt: 2,
          provider: 'apimart', model: 'kling-v3', taskKind: 'text_to_video', idempotencyKey: 'k-new',
          nodeId: 'node-vid-target', errorCode: 'provider_task_failed', errorMessage: 'target video failed',
          metadata: { shotId: 's1' }, createdAt: '2026-08-25T00:01:00.000Z', updatedAt: NOW,
        }
        const artifacts: ProductionArtifact[] = [{
          artifactId: 'art-cross-node', stageId: 'generate', jobId: 'job-legacy-other-node',
          kind: 'video', status: 'ready', version: 1, projectRelativePath: rel,
          width: 1920, height: 1080, createdAt: '2026-08-25T00:00:00.000Z',
        }]
        const payload = buildMaterializeShotsPayload(
          run([videoShot], [crossNodeLegacyJob, newerTargetFailure], artifacts),
          { projectRoot, resolveNodeKind: (nodeId) => (nodeId === 'node-vid-target' ? 'video' : 'image') },
        )!
        const projected = payload.shots[0]!
        expect(projected.results).toBeUndefined()
        expect(projected.runRecordId).toBeUndefined()
        expect(projected.mediaDimensions).toBeUndefined()
        expect(projected.generation).toMatchObject({
          state: 'failed',
          runRecordId: 'production-job-target-fail',
          message: 'target video failed',
        })
      } finally {
        fs.rmSync(projectRoot, { recursive: true, force: true })
      }
    },
  )
})
