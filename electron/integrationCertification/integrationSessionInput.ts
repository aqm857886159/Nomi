// 接入会话共享的入站校验。整份工作流在创建会话前校验，避免半份输入先入库。
import { sanitizeWorkflowBinding, sanitizeWorkflowEnumOptions } from "./integrationWorkflowBinding";

const MAX_TEXT = 64 * 1024;
export const MAX_WORKFLOW = 2 * 1024 * 1024;

export function text(value: unknown, name: string, max = MAX_TEXT): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) throw new Error(`Invalid ${name}`);
  return value.trim();
}
export function id(value: unknown, name: string): string {
  const normalized = text(value, name, 160);
  if (!/^[A-Za-z0-9._-]+$/.test(normalized)) throw new Error(`Invalid ${name}`);
  return normalized;
}

export type ComfyWorkflowSubmission = {
  workflow: string;
  binding?: unknown;
  enumOptions?: unknown;
  modelKey?: unknown;
  uiWorkflow?: unknown;
};

/** 完整提交缺省的字段也要替换。新建不会沿用上次编辑的模型键或 UI 图。 */
export function submittedWorkflow(input: ComfyWorkflowSubmission) {
  return {
    workflow: text(input.workflow, "workflow", MAX_WORKFLOW),
    workflowBinding: sanitizeWorkflowBinding(input.binding),
    workflowEnumOptions: sanitizeWorkflowEnumOptions(input.enumOptions),
    modelKey: input.modelKey === undefined ? undefined : id(input.modelKey, "modelKey"),
    uiWorkflow: input.uiWorkflow === undefined ? undefined : text(input.uiWorkflow, "uiWorkflow", MAX_WORKFLOW),
  };
}
