// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MantineProvider } from "@mantine/core";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { captureResidentSendContext } from "../../src/workbench/ai/resident/ResidentComposerContext";
import WorkbenchEditor from "../../src/workbench/creation/WorkbenchEditor";
import { markdownToTiptapContent } from "../../src/workbench/creation/markdownToTiptap";
import { getDocumentSessionPort, writeDocumentThroughSessionPort } from "../../src/workbench/project/documentSessionPort";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";
import { createDefaultWorkbenchDocument } from "../../src/workbench/workbenchTypes";
import { createDesktopLaneTools } from "../agentLane/laneDesktopTools";
import type { LaneToolOutcome } from "../agentLane/laneRuntimePort";
import { laneFailureOfThrown } from "../shared/agentLane/laneToolContract";
import type { PreconditionSet, TargetRef } from "../shared/capabilityTargeting";
import type { DesktopCanvasReadRuntime } from "./canvasReadMainRuntime";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority, type CanvasReadSurfaceRegistry } from "./canvasReadSurfaceRegistry";
import { createMainCapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import { createProjectAgentProposalReceiptService } from "./projectAgentProposalReceiptStore";
import { resolveVerifiedCapabilityExecutionTarget } from "./verifiedCapabilityInvocation";
import { openAndCommit } from "./canvasReadSurfaceTestSupport";

// Give the desktop lane a real registry scoped to this test's project.
const desktop = vi.hoisted(() => ({ registry: undefined as CanvasReadSurfaceRegistry | undefined }));
vi.mock("./canvasReadSurfaceRuntime", () => ({ canvasReadSurfaceRuntime: desktop }));

const original = "para1\n\npara2\n\npara3";
const rewritten = "para1\n\nrevised\n\npara3";
const script = (text: string) => ({ type: "doc", content: markdownToTiptapContent(text) });
const stored = () => useWorkbenchStore.getState().workbenchDocuments[0].contentJson;

async function selectMiddleParagraph() {
  // jsdom has no layout for the editor toolbar or selection popover.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", (media: string) => Object.assign(new EventTarget(), {
    media, matches: false, addListener() {}, removeListener() {},
  }));
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => document.body.getClientRects();
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    onTestFinished(() => {
      Reflect.deleteProperty(Range.prototype, "getClientRects");
      Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    });
  }

  const previous = useWorkbenchStore.getState();
  const draft = { ...createDefaultWorkbenchDocument(), contentJson: script(original), updatedAt: 1000 };
  useWorkbenchStore.setState({ workspaceMode: "creation", workbenchDocuments: [draft], activeDocumentId: draft.id });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    useWorkbenchStore.setState(previous);
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(createElement(MantineProvider, { env: "test", children: createElement(WorkbenchEditor) })));
  const editor = host.querySelector<TiptapEditorHTMLElement>(".tiptap")!.editor!;
  expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  const from = editor.state.doc.child(0).nodeSize + 1;
  const to = from + editor.state.doc.child(1).content.size;
  act(() => { editor.commands.setTextSelection({ from, to }); });
  expect(getDocumentSessionPort().readSelectionText()).toBe("para2");
  expect(getDocumentSessionPort().readState().anchor).toMatchObject({ kind: "range", from, to });
  return { editor, host, unmount: () => act(async () => root.render(null)) };
}

async function writeSelection(captured: ReturnType<typeof captureResidentSendContext>): Promise<LaneToolOutcome> {
  const projectRoot = mkdtempSync(join(tmpdir(), "nomi-script-selection-"));
  onTestFinished(() => rmSync(projectRoot, { recursive: true, force: true }));
  mkdirSync(join(projectRoot, ".nomi"));
  const binding = { projectId: "script", immutableProjectUuid: "00000000-0000-4000-8000-000000000001", projectGeneration: 1 };
  const ownerAuthority = createSurfaceOwnerAuthority();
  const owner = ownerAuthority.capture({
    contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3, origin: "file://", isLive: () => true,
  });
  const registry = createCanvasReadSurfaceRegistry({
    ownerAuthority,
    resolveProjectIdentity: async () => ({ ...binding, canonicalRootPath: projectRoot, canonicalRootDigest: "root" }),
  });
  const suspension = registry.suspend(owner, { surfaceInstanceId: "surface" });
  const committed = await openAndCommit(registry, owner, { projectId: binding.projectId, suspension });
  const session = registry.openProjectSession(owner, committed.binding);
  desktop.registry = registry;

  // Bridge IPC in-process without deriving or repairing the executor's target.
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: () => { throw new Error("Unexpected canvas read"); },
    resolveDocumentWritePort: (invocation) => {
      const address = resolveVerifiedCapabilityExecutionTarget(invocation);
      if (address.kind !== "document-write-surface") throw new Error("Expected document write");
      return { write: async (input) => writeDocumentThroughSessionPort({
        ...input, documentId: address.documentId,
        target: input.target as TargetRef, preconditions: input.preconditions as PreconditionSet,
        assertCurrent: () => { registry.resolveProjectSession(address.session); },
      }) };
    },
  });
  const { revision, contentHash } = captured.documentState;
  const policy = useWorkbenchStore.getState().projectAgentApprovalPolicy;
  const lane = createDesktopLaneTools({
    session, binding,
    surface: { executor, surfaceCapture: {}, surfacePortRuntime: {} } as unknown as DesktopCanvasReadRuntime,
    receipts: createProjectAgentProposalReceiptService({ projectRoot, binding }),
    context: () => ({
      ...captured.context, documentId: captured.activeDocumentId,
      preconditions: { document: { revision, contentHash } }, approvalPolicy: policy,
    }),
    approvalPolicy: () => policy, generationFactory: () => undefined, modelDefaults: undefined,
    spendCard: { whenCardCloses: () => { throw new Error("Unexpected spend"); } },
  });
  const call = { toolName: "write_script", toolCallId: "edit", args: { where: "selection", content: "revised" } };
  const signal = new AbortController().signal;
  try {
    const tool = lane.tools.find((candidate) => candidate.name === call.toolName);
    if (!tool) throw new Error("Missing write_script tool");
    // Production prepare translates where to nomi_document_edit and mints the verified invocation.
    try {
      await lane.toolLifecycle.prepare(call, signal);
    } catch (error) {
      return { ok: false, failure: laneFailureOfThrown(call.toolName, error) };
    }
    await lane.toolLifecycle.approved(call, async () => {}, undefined);
    return await act(async () => tool.execute(tool.schema.parse(call.args), { toolCallId: call.toolCallId, signal }));
  } finally {
    lane.toolLifecycle.settled(call);
    lane.dispose();
    desktop.registry = undefined;
  }
}

function expectSafeRefusal(result: LaneToolOutcome) {
  expect(stored()).toEqual(script(original));
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(["document_position_unavailable", "surface_port_stale", "capability_target_stale", "capability_input_invalid"])
      .toContain(result.failure.code);
  }
}

describe('P0-A1 · write_script where="selection"', () => {
  it("replaces only the selected paragraph in creation", async () => {
    const { editor } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "range" } });
    const result = await writeSelection(turn);
    expect(result).toMatchObject({ ok: true, details: { applied: true } });
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(rewritten);
    expect(stored()).toEqual(script(rewritten));
  });

  it("never widens a canvas turn to a whole-script replacement", async () => {
    const { editor, host } = await selectMiddleParagraph();
    // WorkbenchShell hides a previously opened creation workspace, keeping its editor mounted.
    host.hidden = true;
    act(() => { useWorkbenchStore.getState().setWorkspaceMode("generation"); });
    const turn = captureResidentSendContext("generation", "Rewrite the selection", []);
    expect(turn.context.target.kind).toBe("canvas");
    expect(turn.documentState.anchor.kind).toBe("range");
    const result = await writeSelection(turn);
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(result.ok ? rewritten : original);
    if (result.ok) expect(stored()).toEqual(script(rewritten));
    else expectSafeRefusal(result);
  });

  it("preserves the script when the editor is already absent at capture", async () => {
    const { unmount } = await selectMiddleParagraph();
    await unmount();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "whole-document" } });
    expectSafeRefusal(await writeSelection(turn));
  });

  it("does not turn a collapsed selection into an insertion", async () => {
    const { editor } = await selectMiddleParagraph();
    act(() => { editor.commands.setTextSelection(editor.state.selection.from); });
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.documentState.anchor.kind).toBe("cursor");
    expectSafeRefusal(await writeSelection(turn));
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  });

  it("rejects a frozen selection after a revision change even if the text still matches", async () => {
    const { editor } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    const document = useWorkbenchStore.getState().workbenchDocuments[0];
    act(() => { useWorkbenchStore.setState({ workbenchDocuments: [{ ...document, updatedAt: document.updatedAt + 1 }] }); });
    expectSafeRefusal(await writeSelection(turn));
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  });

  it("rejects a captured range if the editor unmounts before execution", async () => {
    const { unmount } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "range" } });
    await unmount();
    const result = await writeSelection(turn);
    expect(stored()).toEqual(script(original));
    expect(result).toMatchObject({ ok: false, failure: { code: "document_position_unavailable" } });
  });
});
