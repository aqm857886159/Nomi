// 失败句子里「哪一张」的号和名字归画布的参考栏说了算；翻译层在 observability，不反过来依赖画布，由画布登记进来。
type ReferenceNamer = (ref: string, nodeId: string) => string | null

let namer: ReferenceNamer = () => null

export const setFailureReferenceNamer = (next: ReferenceNamer): void => { namer = next }

export const liveReferenceName = (ref: string, nodeId: string): string | null => namer(ref, nodeId)
