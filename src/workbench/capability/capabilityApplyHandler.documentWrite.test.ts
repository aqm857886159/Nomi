import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocumentAnchorRef } from "../../../electron/shared/capabilityTargeting";
import { documentWriteInputOf } from "../../../electron/shared/agentCapabilities/verbs/verbSemanticInput";
import { PROJECT_NOT_OPEN_IN_WINDOW_CODE } from "../../../electron/shared/capabilityApplyReply";
import { documentPlainText } from "../../../electron/shared/document/documentContent";
import { useWorkbenchStore } from "../workbenchStore";
import { createDefaultWorkbenchDocument } from "../workbenchTypes";
import {
  overrideDocumentSessionPort,
  type DocumentSessionPort,
} from "../project/documentSessionPort";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../project/projectSessionTestHarness";
import { setActiveWorkbenchProjectSaveTarget } from "../project/workbenchProjectSession";
import type { WorkbenchProjectRecordV1 } from "../project/projectRecordSchema";
import { handleCapabilityApply } from "./capabilityApplyHandler";

const PROJECT = "project-1";
const persist = vi.fn(async (): Promise<WorkbenchProjectRecordV1 | null> => ({ id: PROJECT, revision: 8 }) as WorkbenchProjectRecordV1);

const originalDocumentId = useWorkbenchStore.getState().activeDocumentId;
const originalDocuments = useWorkbenchStore.getState().workbenchDocuments;
const originalPage = useWorkbenchStore.getState().workspaceMode;
let restoreOverride: (() => void) | null = null;

let projectSession: ProjectSessionTestHarness;
beforeEach(async () => {
  persist.mockClear();
  projectSession = createProjectSessionTestHarness();
  await projectSession.open(PROJECT);
  setActiveWorkbenchProjectSaveTarget({ projectId: PROJECT, canPersist: () => true, persist });
});
afterEach(() => {
  setActiveWorkbenchProjectSaveTarget(null);
  projectSession.dispose();
  restoreOverride?.();
  restoreOverride = null;
  useWorkbenchStore.setState({ activeDocumentId: originalDocumentId, workbenchDocuments: originalDocuments, workspaceMode: originalPage });
});

function fakePort(anchor: DocumentAnchorRef = { kind: "whole-document" }) {
  const port = {
    readFullText: () => "已有文稿",
    readSelectionText: () => "",
    readState: vi.fn(() => ({
      revision: 4,
      contentHash: "fnv1a-current",
      anchor,
    })),
    applyDocumentWrite: vi.fn(() => ({ applied: true as const, revision: 5, contentHash: "fnv1a-next" })),
  };
  return port as DocumentSessionPort & { readState: ReturnType<typeof vi.fn>; applyDocumentWrite: ReturnType<typeof vi.fn> };
}

describe("document.write renderer capability boundary", () => {
  const selection = documentWriteInputOf({ where: "selection", content: "revised" });

  it("binds an MCP selection edit only to a live range in the requested document", async () => {
    const anchor = { kind: "range", from: 2, to: 7, selectedTextHash: "fnv1a-text" } as const;
    const port = fakePort(anchor);
    restoreOverride = overrideDocumentSessionPort(port);
    useWorkbenchStore.setState({ activeDocumentId: "document-live", workspaceMode: "creation" });

    await expect(handleCapabilityApply("document.write", { projectId: PROJECT, ...selection, documentId: "other" }))
      .rejects.toMatchObject({ code: "capability_target_stale" });
    expect(port.applyDocumentWrite).not.toHaveBeenCalled();
    await handleCapabilityApply("document.write", { projectId: PROJECT, ...selection, documentId: "document-live" });
    expect(port.applyDocumentWrite).toHaveBeenCalledWith({
      operation: "replace", content: "revised",
      target: { kind: "document", documentId: "document-live", anchor },
      preconditions: { document: { revision: 4, contentHash: "fnv1a-current" } },
    });
  });

  it("keeps the baseline intact for MCP selection edits but permits explicit whole replacement", async () => {
    const document = { ...createDefaultWorkbenchDocument(), id: "document-baseline", updatedAt: 1 };
    useWorkbenchStore.setState({ workbenchDocuments: [document], activeDocumentId: document.id });
    await expect(handleCapabilityApply("document.write", { projectId: PROJECT, ...selection })).rejects.toMatchObject({ code: "document_position_unavailable" });
    expect(useWorkbenchStore.getState().workbenchDocuments).toEqual([document]);
    await handleCapabilityApply("document.write", { projectId: PROJECT, operation: "replace", content: "whole" });
    expect(documentPlainText(useWorkbenchStore.getState().workbenchDocuments[0]!.contentJson)).toBe("whole");
  });

  it("reads the live document state and applies the verified write through the session port", async () => {
    const port = fakePort();
    restoreOverride = overrideDocumentSessionPort(port);
    useWorkbenchStore.setState({ activeDocumentId: "document-live" });

    const result = await handleCapabilityApply("document.write", {
      projectId: PROJECT,
      operation: "append",
      content: "追加的 Unicode 内容😀",
    });

    expect(result).toEqual({ applied: true, revision: 5, contentHash: "fnv1a-next" });
    expect(port.readState).toHaveBeenCalledOnce();
    expect(port.applyDocumentWrite).toHaveBeenCalledWith({
      operation: "append",
      content: "追加的 Unicode 内容😀",
      target: { kind: "document", documentId: "document-live", anchor: { kind: "whole-document" } },
      preconditions: { document: { revision: 4, contentHash: "fnv1a-current" } },
    });
  });

  // 创作页从未挂载（没有增强覆盖）：apply 路径照样落到 store——这就是 J 块要修的那条路。
  it("appends to the store document through the baseline port when no editor is mounted", async () => {
    const document = { ...createDefaultWorkbenchDocument(), id: "document-baseline", updatedAt: 1 };
    useWorkbenchStore.setState({ workbenchDocuments: [document], activeDocumentId: document.id });

    const result = await handleCapabilityApply("document.write", {
      projectId: PROJECT,
      operation: "append",
      content: "第一句。",
    });

    const written = useWorkbenchStore.getState().workbenchDocuments.find((item) => item.id === document.id)!;
    expect(documentPlainText(written!.contentJson)).toBe("第一句。");
    expect(result).toMatchObject({ applied: true, revision: written.updatedAt });
  });

  it("says applied only after the project that got the text is saved", async () => {
    const port = fakePort();
    restoreOverride = overrideDocumentSessionPort(port);
    useWorkbenchStore.setState({ activeDocumentId: "document-live" });
    const order: string[] = [];
    port.applyDocumentWrite.mockImplementation(() => { order.push("written"); return { applied: true as const, revision: 5, contentHash: "fnv1a-next" }; });
    persist.mockImplementationOnce(async () => { order.push("saved"); return { id: PROJECT, revision: 8 } as WorkbenchProjectRecordV1; });
    await handleCapabilityApply("document.write", { projectId: PROJECT, operation: "append", content: "一段" });
    expect(order).toEqual(["written", "saved"]);
  });

  it.each<readonly [string, () => Promise<WorkbenchProjectRecordV1 | null>]>([
    ["the save fails", async () => { throw new Error("disk full"); }],
    ["nothing was saved", async () => null],
    ["another project was saved", async () => ({ id: "project-2", revision: 8 }) as WorkbenchProjectRecordV1],
  ])("never answers applied when %s", async (_label, outcome) => {
    restoreOverride = overrideDocumentSessionPort(fakePort());
    useWorkbenchStore.setState({ activeDocumentId: "document-live" });
    persist.mockImplementationOnce(outcome);
    await expect(handleCapabilityApply("document.write", { projectId: PROJECT, operation: "append", content: "一段" }))
      .rejects.toMatchObject({ code: "capability_receipt_unresolved" });
  });

  // 停在项目库页、刚打开还没接上保存、开的是别的项目：写进内存没有人存，所以一个字都不许写。
  it.each([
    ["no project is open", null],
    ["the project is not ready to save yet", { projectId: PROJECT, canPersist: () => false, persist }],
    ["another project is open", { projectId: "project-2", canPersist: () => true, persist }],
  ] as const)("writes nothing and says the project is not here when %s", async (_label, target) => {
    const port = fakePort();
    restoreOverride = overrideDocumentSessionPort(port);
    useWorkbenchStore.setState({ activeDocumentId: "document-live" });
    setActiveWorkbenchProjectSaveTarget(target);
    await expect(handleCapabilityApply("document.write", { projectId: PROJECT, operation: "append", content: "一段" }))
      .rejects.toMatchObject({ code: PROJECT_NOT_OPEN_IN_WINDOW_CODE });
    expect(port.applyDocumentWrite).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it.each([
    ["unknown operation", { operation: "delete" }],
    ["empty content", { operation: "append", content: "" }],
    ["missing active document", { activeDocumentId: "" }],
  ] as const)("fails closed for document.write %s before applying", async (_label, state) => {
    const port = fakePort();
    restoreOverride = overrideDocumentSessionPort(port);
    useWorkbenchStore.setState({ activeDocumentId: "activeDocumentId" in state ? state.activeDocumentId : "document-live" });

    await expect(handleCapabilityApply("document.write", {
      projectId: PROJECT,
      operation: "operation" in state ? state.operation : "append",
      content: "content" in state ? state.content : "valid content",
    })).rejects.toThrow();
    expect(port.applyDocumentWrite).not.toHaveBeenCalled();
  });

  it("reads only the live selection of the requested creation document", async () => {
    const port = fakePort({
      kind: "range", from: 2, to: 7, selectedTextHash: "fnv1a-text",
    });
    const readFullText = vi.fn(() => "完整文稿，不应返回");
    const readSelectionText = vi.fn(() => "第三句选段");
    restoreOverride = overrideDocumentSessionPort({
      ...port,
      readFullText,
      readSelectionText,
    });
    useWorkbenchStore.setState({
      activeDocumentId: "document-live",
      workspaceMode: "creation",
    });

    const request = {
      projectId: PROJECT,
      documentId: "document-live",
      scope: "selection",
    };

    await expect(handleCapabilityApply("document.read", request))
      .resolves.toEqual({ text: "第三句选段" });

    await expect(handleCapabilityApply("document.read", {
      ...request, documentId: "other",
    })).resolves.toBeNull();

    readSelectionText.mockReturnValue("");
    await expect(handleCapabilityApply("document.read", request))
      .resolves.toBeNull();

    expect(readFullText).not.toHaveBeenCalled();
  });

  it("does not treat a cursor as a document selection", async () => {
    const port = fakePort({
      kind: "cursor", position: 1, beforeHash: "a", afterHash: "b",
    });
    const readSelectionText = vi.fn(() => "过期选区");
    restoreOverride = overrideDocumentSessionPort({
      ...port,
      readSelectionText,
    });
    useWorkbenchStore.setState({
      activeDocumentId: "document-live",
      workspaceMode: "creation",
    });

    await expect(handleCapabilityApply("document.read", {
      projectId: PROJECT,
      documentId: "document-live",
      scope: "selection",
    })).resolves.toBeNull();

    expect(readSelectionText).not.toHaveBeenCalled();
  });
});
