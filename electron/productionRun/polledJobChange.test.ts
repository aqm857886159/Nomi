import { describe, expect, it } from "vitest";
import { canvasProviderId } from "../capabilityCore/canvasTransportProvider";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { polledJobChange } from "./productionGenerationMaterialization";
import { OUTPUT_RETRIEVAL_FAILED } from "./productionRunTypes";

// 钱已经花了、结果没落地时，任务号留不留：留着 = 能免费再取；清掉 = 再发前先问。
const job = { jobId: "job-1", status: "polling", providerStatus: "queued", provider: canvasProviderId("relay"), providerTaskId: "task-1" } as const;
const incomplete = tagNomiError("retrieval-download", "视频不完整");
const poll = (id: string, errorCode?: string) => ({ status: "failed", observedAt: "2026-12-25T00:00:00.000Z",
  raw: { id, kind: "image_to_video", status: "failed", assets: [], raw: {}, error: incomplete, ...(errorCode ? { errorCode } : {}) } });

describe("一次查询的结果怎么记到作业上", () => {
  it("同一笔任务能免费再取：留着任务号，就算这份回话在本机重放也一样", () => {
    for (const localFailure of [undefined, incomplete]) {
      const change = polledJobChange(job, poll("task-1", OUTPUT_RETRIEVAL_FAILED), localFailure);
      expect(change?.payload.patch).toMatchObject({ errorCode: OUTPUT_RETRIEVAL_FAILED, errorMessage: incomplete });
      expect(change?.payload.patch).not.toHaveProperty("providerTaskId");
    }
  });

  it("只有本机存的回话、重放必然一样：清掉任务号，不给假的重新取回", () => {
    expect(polledJobChange(job, poll("task-1"), incomplete)?.payload.patch)
      .toMatchObject({ errorCode: OUTPUT_RETRIEVAL_FAILED, errorMessage: incomplete, providerTaskId: "" });
  });

  it("诊断说的是别的任务：不当成这一笔能再取", () => {
    expect(polledJobChange(job, poll("other", OUTPUT_RETRIEVAL_FAILED))?.payload.patch).toMatchObject({ errorCode: "provider_task_failed" });
  });
});
