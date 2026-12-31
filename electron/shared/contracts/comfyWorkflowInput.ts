/** Fixed guidance for workflow input errors. Node keys and converter diagnostics are never copy. */
export const COMFY_WORKFLOW_INPUT = {
  "zh-CN": {
    "comfyWorkflow.invalidJson": "不是合法 JSON —— 请粘贴完整的 ComfyUI workflow.json 或 workflow_api.json。",
    "comfyWorkflow.invalidShape": "workflow 格式不对（应是节点对象）。",
    "comfyWorkflow.uiFormat": "这是 ComfyUI 保存的界面工作流，需要连接当前 ComfyUI 才能自动转换；启动后重试，也可以改用 Workflow → Export (API) 导出。",
    "comfyWorkflow.empty": "工作流是空的。请粘贴包含节点的工作流。",
    "comfyWorkflow.missingClassType": "工作流里有节点缺少 class_type。请从 ComfyUI 的 Workflow → Export (API) 重新导出。",
  },
  en: {
    "comfyWorkflow.invalidJson": "Invalid JSON. Paste a complete ComfyUI workflow.json or workflow_api.json.",
    "comfyWorkflow.invalidShape": "Invalid workflow shape. It must be a node object.",
    "comfyWorkflow.uiFormat": "This is a ComfyUI interface workflow. Connect the current ComfyUI instance to convert it, or export it as Workflow → Export (API).",
    "comfyWorkflow.empty": "The workflow is empty. Paste a workflow that contains nodes.",
    "comfyWorkflow.missingClassType": "A node is missing class_type. Export the workflow again using Workflow → Export (API) in ComfyUI.",
  },
} as const;

export type ComfyWorkflowInputCode = keyof (typeof COMFY_WORKFLOW_INPUT)["zh-CN"];

/** An imported graph may have been converted from UI to API format by the user's own server. */
export type ComfyWorkflowAnalysisResult<Analysis = unknown> =
  | { ok: true; analysis: Analysis; convertedText?: string; sourceWorkflowText?: string }
  | { ok: false; error: string; code?: ComfyWorkflowInputCode };
