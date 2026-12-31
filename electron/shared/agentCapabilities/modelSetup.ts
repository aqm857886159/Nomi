import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";

/**
 * `model.setup.open`——把「设置 · 模型」面板打开并预填供应商，让**用户**去填 key（设计正本 §5.2 `start_model_setup`）。
 * 输入只有供应商提示。回执只认模型设置实际打开的连接，密钥永远由用户在面板里输入。
 */
export const modelSetupOpenInputSchema = z.strictObject({ provider: z.string().trim().min(1).max(80).optional() });
const modelSetupOpenResultSchema = z.union([
  z.strictObject({ opened: z.literal(true), focusedVendorKey: z.string().min(1).optional() }),
  z.strictObject({ opened: z.literal(true), reason: z.enum(["vendor_not_found", "vendor_changed", "catalog_unavailable"]) }),
  z.strictObject({ opened: z.literal(false), reason: z.enum(["window_hidden", "request_replaced", "timeout"]) }),
]);
type ModelSetupOpenInput = z.infer<typeof modelSetupOpenInputSchema>;
export type ModelSetupOpenResult = z.infer<typeof modelSetupOpenResultSchema>;

export const MODEL_SETUP_OPEN_CAPABILITY = {
  id: "model.setup.open",
  version: 1,
  aliases: { pi: "start_model_setup", method: "nomi_open_model_setup" },
  inputSchema: modelSetupOpenInputSchema,
  outputSchema: modelSetupOpenResultSchema,
  effect: "reversible_write",
  effectClass: "reversible_local",
  undoable: false,
  execution: { port: "document", availability: "renderer_required" },
  exposure: "internal_only",
  requiredScope: "settings:open",
  targetKind: "project",
} as const satisfies CapabilityContract<ModelSetupOpenInput, ModelSetupOpenResult>;
