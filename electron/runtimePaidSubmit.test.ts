// 只有提交那一步算付费提交（它等 10 分钟、超时按结果未知处理）；查询和取结果不许带。
import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ paidSubmit?: boolean } | undefined>);
vi.mock("./vendor/vendorHttp", async (original) => ({
  ...(await original<typeof import("./vendor/vendorHttp")>()),
  requestJson: vi.fn(async (...args: unknown[]) => { sent.push(args[8] as { paidSubmit?: boolean }); return {}; }),
}));

import { executeProfileOperation } from "./runtime";

describe("executeProfileOperation 的付费提交标记", () => {
  it.each([["create", true], ["query", false], ["result", false]] as const)("%s → paidSubmit %s", async (stage, paid) => {
    sent.length = 0;
    await executeProfileOperation({
      vendor: { key: "acme", authType: "none", baseUrlHint: "http://acme.example" } as never,
      model: { vendorKey: "acme", modelKey: "m", kind: "image" } as never, apiKey: "",
      request: { kind: "text_to_image", prompt: "p", extras: {} },
      operation: { method: "GET", path: "/x" } as never, stage,
    });
    expect(sent.map((options) => options?.paidSubmit)).toEqual([paid]);
  });
});
