import { desktopT } from '../desktopStrings';
import { describe, expect, it, vi } from "vitest";

import { handleDocumentEditConfirmation } from "./mcpDocumentConfirmation";

const input = {
  id: 7,
  args: { operation: "append", content: "真实文档" },
  routedMethod: "document.write",
  built: { leaseHandle: "lease", projectId: "project", operation: "append", content: "真实文档" },
};

function dependencies(confirm: { supported: boolean; confirmed?: boolean; action?: "decline" | "timeout" }, locale: "en" | "zh-CN" = "en") {
  const reply = vi.fn();
  const invokeForRequest = vi.fn(async (method: string): Promise<unknown> =>
    method === "document.write-target" ? { projectName: "雨夜追凶" } : { applied: true, revision: 2 });
  const elicitBooleanConfirm = vi.fn(async () => confirm);
  return {
    reply,
    invokeForRequest,
    elicitBooleanConfirm,
    buildToolResultPayload: vi.fn((_toolName, _args, result) => ({ content: [{ type: "text", text: JSON.stringify(result) }] })),
    locale: () => locale,
  };
}

describe("MCP document confirmation helper", () => {
  it.each([
    ["zh-CN", "把这次修改写进项目《雨夜追凶》的剧本？"],
    ["en", "Write this change into the script of project “雨夜追凶”?"],
  ] as const)("asks in %s which project's script it writes into, without promising an undo", async (locale, message) => {
    const deps = dependencies({ supported: false }, locale);
    await handleDocumentEditConfirmation(input, deps);
    expect(deps.elicitBooleanConfirm).toHaveBeenCalledWith(expect.objectContaining({ message }), undefined);
    expect(JSON.stringify(deps.elicitBooleanConfirm.mock.calls)).not.toMatch(/撤销|undo|revers/i);
    expect(deps.invokeForRequest.mock.calls).toEqual([["document.write-target", { leaseHandle: "lease", projectId: "project" }]]);
  });

  it("does not ask the creator anything when the lease no longer names a project", async () => {
    const deps = dependencies({ supported: true, confirmed: true });
    deps.invokeForRequest.mockRejectedValueOnce(new Error("lease expired"));
    await expect(handleDocumentEditConfirmation(input, deps)).rejects.toThrow("lease expired");
    expect(deps.elicitBooleanConfirm).not.toHaveBeenCalled();
  });

  it("forwards an approved human decision with documentConfirmed", async () => {
    const deps = dependencies({ supported: true, confirmed: true, action: undefined });

    await handleDocumentEditConfirmation(input, deps);

    expect(deps.invokeForRequest).toHaveBeenCalledWith("document.write", input.built, { documentConfirmed: true });
    expect(deps.reply).toHaveBeenCalledWith(7, expect.objectContaining({ content: expect.anything() }));
  });

  it.each([
    [{ supported: true, confirmed: false, action: "decline" as const }, "declined"],
    [{ supported: true, confirmed: false, action: "timeout" as const }, "timeout"],
    [{ supported: false }, "client_cannot_confirm"],
  ])("returns typed fail-closed evidence for %s", async (confirm, reason) => {
    const deps = dependencies(confirm);

    await handleDocumentEditConfirmation(input, deps);

    expect(deps.invokeForRequest).not.toHaveBeenCalledWith("document.write", expect.anything(), expect.anything());
    expect(deps.reply).toHaveBeenCalledWith(7, expect.objectContaining({
      isError: true,
      structuredContent: { nomiOutcome: { operation: "document.write", applied: false, denied: true, reason } },
    }));
  });

  it("uses the Chinese fail-closed message when the user declines", async () => {
    const deps = dependencies({ supported: true, confirmed: false, action: "decline" }, "zh-CN");

    await handleDocumentEditConfirmation(input, deps);

    expect(deps.reply).toHaveBeenCalledWith(7, expect.objectContaining({
      content: [{ type: "text", text: desktopT('document.denied', {}, 'zh-CN') }],
    }));
  });
});
