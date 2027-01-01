// 试验写法：节点上没有状态原值、进度和跑的记录，只有一个拆不开的把手；忙不忙只问一处，长什么样只有一个组件画。
import type { JSX } from 'react'
import type { GenerationCanvasNode } from '../../../src/workbench/generationCanvas/model/generationCanvasTypes'

declare const sealed: unique symbol
/** 拆不开：看不见里面、比不了字串、也当不回原来的节点类型。 */
export type Sealed = { readonly [sealed]: 'status' }
export type Node = Omit<GenerationCanvasNode, 'status' | 'progress' | 'runs'> & { readonly status?: Sealed; readonly progress?: Sealed; readonly runs?: Sealed }
export declare function shotBusy(of: Node): boolean
export declare function GenerationStatus(props: { of: Node }): JSX.Element
const _STATUS_WORDS = { running: '生成中' }
export type Words = keyof typeof _STATUS_WORDS
