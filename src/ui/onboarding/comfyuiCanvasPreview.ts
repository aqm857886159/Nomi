// 「画布节点预览 · 实时」的视图模型：**这条工作流在生成画布上会长成什么样**（纯函数，可单测）。
import { workflowMediaBindings, type WorkflowBinding, type WorkflowParamType } from './comfyuiWorkflowBinding'

/** 画布上一个可填控件的类型。media 槽 = 拖图/拖视频/拖音频的方框，不是输入框。 */
type PreviewFieldKind = 'prompt' | 'image' | 'video' | 'audio' | WorkflowParamType

export type PreviewField = {
  /** 稳定 key（React key + 走查定位）。角色槽用角色名，可调字段用 paramKey。 */
  key: string
  kind: PreviewFieldKind
  /** 角色槽的文案由渲染层按 kind 取 i18n；可调字段用用户自己起的 label（已是他的语言）。 */
  labelKey?: string
  label?: string
  defaultValue?: string | number | boolean
  /** 这个控件由哪个节点的哪个输入来的——预览里标出来，改绑时能一眼对上图上哪张卡。 */
  nodeId: string
  inputKey?: string
  /** combo 参数在画布是真实文件下拉（enumOptions 随导入烤进控件）；这里同样给下拉，别假装是自由输入框。
   *  选项保留 ComfyUI 的 wire 原类型（数字就是数字），试跑时按选中项的类型发回。 */
  options?: Array<string | number | boolean>
}

export type EnumOption = { classType: string; inputKey: string; options: Array<string | number | boolean> }

export type CanvasPreview = {
  fields: PreviewField[]
  /** 没有任何控件 = 画布上这个节点只有一个「生成」钮。空态要说清，不是留白。 */
  isEmpty: boolean
}

/** 参数 → 本机 combo 可选值（按 classType+inputKey 对齐，和导入时烤进控件的口径一致）。 */
function optionsFor(
  enumOptions: readonly EnumOption[] | undefined,
  classTypeByNodeId: ReadonlyMap<string, string>,
  nodeId: string,
  inputKey: string,
): Array<string | number | boolean> | undefined {
  if (!enumOptions?.length) return undefined
  const classType = classTypeByNodeId.get(nodeId)
  if (!classType) return undefined
  const matched = enumOptions.find((e) => e.classType === classType && e.inputKey === inputKey)
  return matched?.options.length ? matched.options : undefined
}

/**
 * binding（+ 本机 combo 可选值）→ 画布上会出现的控件清单。
 * 顺序固定：提示词 → 工作流声明的媒体输入（按声明顺序）→ 可调字段（按用户添加顺序）。
 * 固定顺序是为了让「改一处」只让那一处动，别整列重排——重排会让人以为改坏了别的东西。
 */
export function buildCanvasPreview(
  binding: WorkflowBinding | null,
  input: {
    classTypeByNodeId?: ReadonlyMap<string, string>
    enumOptions?: readonly EnumOption[]
  } = {},
): CanvasPreview {
  const fields: PreviewField[] = []
  if (!binding) return { fields, isEmpty: true }
  const classTypeByNodeId = input.classTypeByNodeId ?? new Map<string, string>()

  if (binding.promptNodeId && binding.promptInputKey) {
    fields.push({
      key: 'prompt',
      kind: 'prompt',
      labelKey: 'prompt',
      nodeId: binding.promptNodeId,
      inputKey: binding.promptInputKey,
    })
  }
  for (const image of workflowMediaBindings(binding)) {
    const isReserved = image.paramKey === 'first_frame_url' || image.paramKey === 'last_frame_url' || image.paramKey === 'source_video_url'
    const key = image.paramKey === 'source_video_url' ? 'sourceVideo' : image.paramKey === 'first_frame_url' ? 'firstFrame' : image.paramKey === 'last_frame_url' ? 'lastFrame' : image.paramKey
    fields.push({
      key,
      kind: image.mediaKind,
      ...(isReserved ? { labelKey: image.paramKey === 'source_video_url' ? 'sourceVideo' : image.paramKey === 'first_frame_url' ? 'firstFrame' : 'lastFrame' } : { label: image.label }),
      nodeId: image.nodeId,
      inputKey: image.inputKey,
    })
  }
  for (const param of binding.params ?? []) {
    fields.push({
      key: param.paramKey,
      kind: param.type,
      label: param.label,
      defaultValue: param.default,
      nodeId: param.nodeId,
      inputKey: param.inputKey,
      options: optionsFor(input.enumOptions, classTypeByNodeId, param.nodeId, param.inputKey),
    })
  }

  return { fields, isEmpty: fields.length === 0 }
}

