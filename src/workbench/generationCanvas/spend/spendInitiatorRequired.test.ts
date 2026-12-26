import { describe, expect, it } from 'vitest'
import type { RowActionContext } from '../../creation/storyboard/exec/storyboardRowActions'
import type { StoryboardPlan } from '../agent/storyboardPlan'
import type { GenerationScopePlan } from '../../../../electron/shared/agentCapabilities/generationShotScope'

/**
 * 付费来源（initiator）在整条链上**必填、没有缺省**（R17：让编译器拦）。
 *
 * 缺省成 'user' 是 fail-open：下一个忘了报来源的新入口，会被当成「用户自己点的便宜单张」直接花钱不问。
 * 这里每一处 `@ts-expect-error` 都是一道护栏——谁把 initiator 改回可选，标注就成了多余的，
 * `check:test-types` 报 TS2578 变红。只取类型、闭包从不执行，不在运行时加载这些模块。
 */
declare const confirmGenerationSpend: typeof import('./spendConfirm').confirmGenerationSpend
declare const confirmAndRunNode: typeof import('../runner/generationRunController').confirmAndRunNode
declare const regenerateNodeInPlace: typeof import('../runner/generationRunController').regenerateNodeInPlace
declare const confirmAndRunPlan: typeof import('../components/batchPlanPreview').confirmAndRunPlan
declare const plan: StoryboardPlan
/** 一份真规划（只有共用主人造得出来）：这样下面那条 @ts-expect-error 只能是因为少了 initiator。 */
declare const scopePlan: GenerationScopePlan

describe('initiator 在付费链上必填', () => {
  it('每一环省掉它都编译不过；分镜行动作要么带手势、要么显式写来源', () => {
    const neverCalled = () => {
      // @ts-expect-error initiator 必填
      void confirmGenerationSpend([], { project: undefined, title: '', message: '', price: [] })
      // @ts-expect-error 问价单（price）必填：弹卡的入口都得说清这批问哪几份价，不会再有「卡弹了、价没有」的入口
      void confirmGenerationSpend([], { project: undefined, title: '', message: '', initiator: 'user' })
      // @ts-expect-error 点击时的项目身份（project）必填：等报价的工夫里换了项目，旧项目的卡不许在新项目里冒出来
      void confirmGenerationSpend([], { title: '', message: '', initiator: 'user', price: [] })
      // @ts-expect-error 第二个参数（含 initiator）必填
      void confirmAndRunNode('node')
      // @ts-expect-error initiator 必填
      void confirmAndRunNode('node', { rerun: true })
      // @ts-expect-error 第二个参数（含 initiator）必填
      void regenerateNodeInPlace('node')
      // @ts-expect-error 第二个参数（含 initiator）必填
      void confirmAndRunPlan(scopePlan)

      // @ts-expect-error 既没手势也没 initiator
      const noSource: RowActionContext = { documentId: 'doc', designId: 'design', plan }
      // @ts-expect-error 手势与 initiator 只能二选一（不许两个来源打架）
      const bothSources: RowActionContext = { documentId: 'doc', designId: 'design', plan, initiator: 'user', gesture: { source: 'agent', txnId: 't' } }
      const fromGesture: RowActionContext = { documentId: 'doc', designId: 'design', plan, gesture: { source: 'agent', txnId: 't' } }
      const explicit: RowActionContext = { documentId: 'doc', designId: 'design', plan, initiator: 'user' }
      return [noSource, bothSources, fromGesture, explicit]
    }
    expect(typeof neverCalled).toBe('function')
  })
})
