// 主线今天的样子：请求类型原样借来（多给一个什么都收的 images，让坏例子只在出错那一处分高下）。
import type { TaskRequestDto } from '../../../src/workbench/api/taskApi'
export type Request = TaskRequestDto & { images?: unknown }
export type ParamText = string
export declare class ReferenceCard { static of(graph: unknown, nodeId: string): ReferenceCard }
export declare class ReferenceImages { constructor(ids: string[]); static of(card: ReferenceCard): ReferenceImages; ids(): string[] }
