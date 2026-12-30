import { z } from "zod";
import { ARTIFACT_REVIEW_DECISIONS } from "./productionRun";

const runId = z.string().trim().min(1).max(160).describe("Run ID.");
const artifactId = z.string().trim().min(1).max(160).describe("Artifact ID.");

// 说明书（描述/何时用/何时不用）**不住这里**：唯一 owner 是 `verbs/productionVerbs.ts`；这里只剩名字与 schema。
const descriptors = {
  get_production_run: {
    name: "get_production_run",
    parameters: z.strictObject({ runId }),
  },
  subscribe_production_run: {
    name: "subscribe_production_run",
    parameters: z.strictObject({
      runId,
      afterCursor: z.int().nonnegative().optional().describe("Last cursor; default 0."),
      waitMs: z.int().min(0).max(25_000).optional().describe("Bounded wait ms."),
    }),
  },
  read_production_artifact: {
    name: "read_production_artifact",
    parameters: z.strictObject({ runId, artifactId }),
  },
  read_production_artifact_content: {
    name: "read_production_artifact_content",
    parameters: z.strictObject({ runId, artifactId }),
  },
  start_production_run: {
    name: "start_production_run",
    parameters: z.strictObject({
      goal: z.string().trim().min(1).max(2_000).describe("Target outcome."),
      playbook: z.string().trim().min(1).max(160).optional().describe("Playbook name."),
      playbookVersion: z.string().trim().min(1).max(64).optional(),
      audience: z.string().trim().min(1).max(500).optional(),
      channel: z.string().trim().min(1).max(200).optional(),
      tone: z.string().trim().min(1).max(200).optional(),
      durationSeconds: z.int().min(1).max(3_600).optional(),
      sellingPoints: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    }),
  },
  control_production_run: {
    name: "control_production_run",
    parameters: z.strictObject({
      runId,
      action: z.enum(["pause", "resume", "cancel", "set_trust"]),
      trustLevel: z.enum(["key_confirm", "budget_only", "confirm_all"]).optional(),
    }),
  },
  decide_production_gate: {
    name: "decide_production_gate",
    parameters: z.strictObject({
      runId,
      gateId: z.string().trim().min(1).max(160),
      decision: z.enum(ARTIFACT_REVIEW_DECISIONS).exclude(["changes_requested"]),
      choiceKey: z.string().trim().min(1).max(40).optional(),
    }),
  },
  revise_production_artifact: {
    name: "revise_production_artifact",
    parameters: z.strictObject({
      runId,
      artifactId,
      expectedVersion: z.int().min(1),
      kind: z.enum(["script", "storyboard"]),
      instruction: z.string().trim().min(1).max(4_000),
    }),
  },
  review_production_artifact: {
    name: "review_production_artifact",
    parameters: z.strictObject({
      runId,
      artifactId,
      expectedVersion: z.int().min(1),
      decision: z.enum(ARTIFACT_REVIEW_DECISIONS),
    }),
  },
  materialize_production_storyboard: {
    name: "materialize_production_storyboard",
    parameters: z.strictObject({ runId, artifactId, expectedVersion: z.int().min(1) }),
  },
} as const;

export const productionRunToolDescriptors = descriptors;
