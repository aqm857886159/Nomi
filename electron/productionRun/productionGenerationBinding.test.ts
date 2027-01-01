import { describe, expect, it } from "vitest";
import { ensureBinding } from "./productionGenerationBinding";
import {
  ProductionGenerationAuthorizationError,
  productionGenerationJobId,
  productionGenerationProviderIdempotencyKey,
} from "./productionGenerationAuthorization";
import type { ExecutionContractV1 } from "../capabilityCore/executionContract";
import type { ProductionRun } from "./productionRunTypes";

const contract = {
  schemaVersion: 1,
  contractHash: "a".repeat(64),
  providerId: "apimart",
  modelId: "gpt-image-2",
  mode: "t2i",
  prompt: "a red paper crane",
  parameters: {},
  references: [],
} as unknown as ExecutionContractV1;

const run = {
  runId: "run-1",
  projectId: "proj-1",
  jobs: [],
} as unknown as ProductionRun;

const deps = {
  immutableProjectUuid: "uuid-1",
  projectGeneration: 1,
};

describe("ensureBinding providerIdempotencyKey", () => {
  it("delegates idempotency key formatting and validation to productionGenerationProviderIdempotencyKey", () => {
    const jobId = productionGenerationJobId(run.runId, contract.contractHash, 1, "shot-1");
    const binding = ensureBinding(deps, run, contract, jobId, 1, 1, "  shot-1  ");
    expect(binding.providerIdempotencyKey).toBe(
      productionGenerationProviderIdempotencyKey(run.runId, contract.contractHash, 1, "shot-1"),
    );

    expect(() => ensureBinding(deps, run, contract, jobId, 0, 1, "shot-1")).toThrow(
      ProductionGenerationAuthorizationError,
    );
  });
});
