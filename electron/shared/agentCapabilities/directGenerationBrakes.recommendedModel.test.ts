import { describe, expect, it } from "vitest";
import { directGenerationBrakeForRun } from "./directGenerationBrakes";

// 型号是宿主挑的：点过一次就记住（点的那次尝试本身就是记录），换了型号再问一次。
describe("direct tier with a host-picked model", () => {
  const run = (nodded: string) => ({
    status: "running",
    jobs: [],
    generationPlan: { candidate: { candidateId: "c1", providerId: "p", modelId: "m", modelAuto: true } },
    handedOverAttempts: new Map([["c1", [{ byHuman: true, job: { status: "needs_attention", provider: "p", model: nodded, createdAt: "2027-01-01T00:00:00.000Z" } }]]]),
  }) as unknown as Parameters<typeof directGenerationBrakeForRun>[1];

  it("stops asking after he approved that model, and asks again for another one", () => {
    expect(directGenerationBrakeForRun({ mode: "direct" }, run("m"))).toBeUndefined();
    expect(directGenerationBrakeForRun({ mode: "direct" }, run("other"))?.reason).toBe("recommended-model");
  });
});
