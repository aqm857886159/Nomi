// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MantineProvider } from "@mantine/core";
import type { Editor, TiptapEditorHTMLElement } from "@tiptap/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { captureResidentSendContext } from "../../src/workbench/ai/resident/ResidentComposerContext";
import WorkbenchEditor from "../../src/workbench/creation/WorkbenchEditor";
import { markdownToTiptapContent } from "../shared/document/markdownToTiptap";
import { handleCapabilityApply } from "../../src/workbench/capability/capabilityApplyHandler";
import { getDocumentSessionPort, writeDocumentThroughSessionPort } from "../../src/workbench/project/documentSessionPort";
import { createProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { normalizePayloadWithQuarantine } from "../../src/workbench/project/projectNormalize";
import { createDefaultWorkbenchProjectPayload, type WorkbenchProjectRecordV1 } from "../../src/workbench/project/projectRecordSchema";
import { setActiveWorkbenchProjectSaveTarget } from "../../src/workbench/project/workbenchProjectSession";
import { useWorkbenchStore, type WorkspaceMode } from "../../src/workbench/workbenchStore";
import { createDefaultWorkbenchDocument } from "../../src/workbench/workbenchTypes";
import { createDesktopLaneTools } from "../agentLane/laneDesktopTools";
import type { LaneToolOutcome } from "../agentLane/laneRuntimePort";
import i18n from "../../src/i18n";
import { landWriting, startWriting } from "../../src/workbench/generationCanvas/runner/textGenerationDocument";
import { laneToolFailureSummary } from "../../src/workbench/ai/lane/laneToolFailureText";
import { laneFailureOfThrown, laneToolPublicFailure, renderLaneToolFailure } from "../shared/agentLane/laneToolContract";
import type { PreconditionSet, TargetRef } from "../shared/capabilityTargeting";
import type { DesktopCanvasReadRuntime } from "./canvasReadMainRuntime";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority, type CanvasReadSurfaceRegistry } from "./canvasReadSurfaceRegistry";
import { createMainCapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import { createProjectAgentProposalReceiptService } from "./projectAgentProposalReceiptStore";
import { resolveVerifiedCapabilityExecutionTarget } from "./verifiedCapabilityInvocation";
import { openAndCommit } from "./canvasReadSurfaceTestSupport";
import { buildToolErrorOutcome } from "./mcpToolErrorResults";

// Give the desktop lane a real registry scoped to this test's project.
const desktop = vi.hoisted(() => ({ registry: undefined as CanvasReadSurfaceRegistry | undefined }));
vi.mock("./canvasReadSurfaceRuntime", () => ({ canvasReadSurfaceRuntime: desktop }));

const original = "para1\n\npara2\n\npara3";
const rewritten = "para1\n\nrevised\n\npara3";
const script = (text: string) => ({ type: "doc", content: markdownToTiptapContent(text) });
const stored = () => useWorkbenchStore.getState().workbenchDocuments[0].contentJson;

async function openScript(text = original) {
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
  const draft = { ...createDefaultWorkbenchDocument(), contentJson: script(text), updatedAt: 1000 };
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
  return { editor, host, unmount: () => act(async () => root.render(null)) };
}

/** The creator clicks into the script (and may drag), then goes elsewhere to ask. */
function clickInto(editor: Editor, from: number, to = from) {
  act(() => { editor.view.dom.focus(); editor.commands.setTextSelection({ from, to }); editor.view.dom.blur(); });
}

async function selectMiddleParagraph() {
  const opened = await openScript();
  const { editor } = opened;
  expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  const from = editor.state.doc.child(0).nodeSize + 1;
  const to = from + editor.state.doc.child(1).content.size;
  clickInto(editor, from, to);
  expect(getDocumentSessionPort().readSelectionText()).toBe("para2");
  expect(getDocumentSessionPort().readState().anchor).toMatchObject({ kind: "range", from, to });
  return opened;
}

async function writeScript(captured: ReturnType<typeof captureResidentSendContext>, args: unknown = { where: "selection", content: "revised" }): Promise<LaneToolOutcome> {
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
  const call = { toolName: "write_script", toolCallId: "edit", args };
  const signal = new AbortController().signal;
  try {
    const tool = lane.tools.find((candidate) => candidate.name === call.toolName);
    if (!tool) throw new Error("Missing write_script tool");
    // Production prepare translates where to nomi_document_edit and mints the verified invocation.
    try {
      // Apply the verb's own normalisation and validation before binding the document.
      call.args = tool.schema.parse(tool.prepareArguments ? tool.prepareArguments(args) : args);
      await lane.toolLifecycle.prepare(call, signal);
    } catch (error) {
      return { ok: false, failure: laneFailureOfThrown(call.toolName, error) };
    }
    await lane.toolLifecycle.approved(call, async () => {}, undefined);
    return await act(async () => tool.execute(call.args, { toolCallId: call.toolCallId, signal }));
  } finally {
    lane.toolLifecycle.settled(call);
    lane.dispose();
    desktop.registry = undefined;
  }
}

/** The window side of an outside Agent's write: the real handler over the same mounted editor. `saved` is the way to disk. */
async function connectOutside() {
  const projectId = "script";
  const session = createProjectSessionTestHarness();
  await session.open(projectId);
  const saved = vi.fn(async () => ({ id: projectId, revision: 2 }) as WorkbenchProjectRecordV1);
  setActiveWorkbenchProjectSaveTarget({ projectId, canPersist: () => true, persist: saved });
  onTestFinished(() => { setActiveWorkbenchProjectSaveTarget(null); session.dispose(); });
  const write = async (operation: string, content = "new") => {
    let reply: unknown;
    await act(async () => { reply = await handleCapabilityApply("document.write", { projectId, operation, content }).catch((error: unknown) => error); });
    return reply;
  };
  return { write, saved };
}

/** WorkbenchShell hides a previously opened creation workspace, keeping its editor mounted. */
function goTo(host: HTMLElement, page: WorkspaceMode) {
  host.hidden = page !== "creation";
  act(() => { useWorkbenchStore.getState().setWorkspaceMode(page); });
}

describe("whole-script format protection", () => {
  const addition = "船票留在码头。";
  // Same words and revision. The editor requires the first block of a task to be a paragraph.
  function draft(type: "codeBlock" | "paragraph") {
    const [first, last] = script("第一场 雨夜码头\n\n林夏跳上船。").content;
    const middle = { type, content: [{ type: "text", text: "EXT. PIER" }] };
    const task = { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [middle] }] };
    return { ...createDefaultWorkbenchDocument(), updatedAt: 1000, contentJson: { type: "doc" as const, content: [first, task, last] } };
  }

  it("still appends from the canvas before opening the writing page and to a text card with the same unknown format", async () => {
    const previous = useWorkbenchStore.getState();
    onTestFinished(() => useWorkbenchStore.setState(previous));
    const writable = draft("paragraph");
    useWorkbenchStore.setState({ workspaceMode: "generation", workbenchDocuments: [writable], activeDocumentId: writable.id });
    const text = getDocumentSessionPort().readFullText();
    const result = await writeScript(captureResidentSendContext("generation", "Append", []), { where: "end", content: addition });
    expect(result).toMatchObject({ ok: true, details: { applied: true } });
    expect(getDocumentSessionPort().readFullText()).toBe(text + "\n" + addition);

    const { contentJson } = draft("codeBlock");
    const writing = startWriting({ contentJson, prompt: "" });
    expect(landWriting(contentJson, { ...writing, text: addition }, true).contentJson?.content)
      .toEqual([...contentJson.content, ...script(addition).content]);
  });

  it("leaves the editor's read-only script intact and reports its update instruction to the Agent and panel", async () => {
    const { host } = await openScript();
    const locked = draft("codeBlock");
    const before = JSON.stringify(locked);
    act(() => useWorkbenchStore.setState({ workbenchDocuments: [locked], activeDocumentId: locked.id }));
    expect(host.querySelector("[data-document-unread]")?.textContent).toContain("EXT. PIER");
    expect(host.querySelector('[contenteditable="true"]')).toBeNull();
    const text = getDocumentSessionPort().readFullText();
    expect(text).toMatch(/第一场 雨夜码头\s+EXT\. PIER\s+林夏跳上船。/);
    const result = await writeScript(captureResidentSendContext("creation", "Append", []), { where: "end", content: addition });
    expect.soft(JSON.stringify(useWorkbenchStore.getState().workbenchDocuments[0])).toBe(before);
    expect.soft(getDocumentSessionPort().readFullText()).toBe(text);
    expect(result).toMatchObject({ ok: false, failure: { code: "document_read_only" } });
    if (result.ok) return;
    const receipt = renderLaneToolFailure(result.failure);
    expect(receipt).toContain(i18n.t("generationCommon.textDocument.unread", { lng: "en" }));
    expect(receipt).not.toMatch(/applied|undo|cmd\+z|ctrl\+z/i);
    for (const lng of ["zh-CN", "en"]) {
      const t = i18n.getFixedT(lng);
      expect(laneToolFailureSummary((key) => t(key as never), laneToolPublicFailure(result.failure))).toBe(i18n.t("generationCommon.textDocument.unread", { lng }));
    }
  });

  it("checks the stored script behind an editable projection in both session ports", async () => {
    const { host, unmount } = await openScript();
    const { write, saved } = await act(connectOutside);
    const clean = { ...createDefaultWorkbenchDocument(), contentJson: script("第一场") };
    const mixed = { ...clean, contentJson: { type: "doc", content: [...clean.contentJson.content, { type: "futureBlock" }] } };
    const missing = { ...createDefaultWorkbenchDocument(), contentJson: {
      type: "doc", content: [{ type: "taskList", content: [{ type: "taskItem", attrs: { checked: false } }] }],
    } };
    const { payload, quarantined } = normalizePayloadWithQuarantine({
      ...createDefaultWorkbenchProjectPayload(), workbenchDocuments: [mixed, missing], activeDocumentId: mixed.id,
    });
    expect(quarantined).toMatchObject([{ container: "documentPart", raw: mixed }]);
    const store = useWorkbenchStore.getState();
    act(() => store.hydrateWorkbenchDocuments(payload.workbenchDocuments!, mixed.id));
    expect(host.querySelector(".tiptap")?.textContent).toBe("第一场");
    const editor = host.querySelector<TiptapEditorHTMLElement>(".tiptap")!.editor!;
    act(() => { editor.commands.insertContent("补记"); });
    expect(getDocumentSessionPort().readFullText()).toContain("补记");
    act(() => { editor.commands.undo(); });
    expect(getDocumentSessionPort().readFullText()).toBe("第一场");
    const before = JSON.stringify(useWorkbenchStore.getState().workbenchDocuments);
    expect.soft(await write("append", addition)).toMatchObject({ code: "document_read_only" });
    await unmount();
    store.setActiveDocumentId(missing.id);
    expect.soft(await write("append", addition)).toMatchObject({ code: "document_read_only" });
    store.setActiveDocumentId(mixed.id);
    expect.soft(await write("replace", addition)).toMatchObject({ code: "document_read_only" });
    expect.soft(JSON.stringify(useWorkbenchStore.getState().workbenchDocuments)).toBe(before);
    expect.soft(saved).not.toHaveBeenCalled();

    store.hydrateWorkbenchDocuments([clean], clean.id);
    expect(await write("append", addition)).toMatchObject({ applied: true });
    expect(getDocumentSessionPort().readFullText()).toBe("第一场\n" + addition);
    expect(saved).toHaveBeenCalledOnce();
  });

  it("rechecks the active script off page, refusing both whole writes but saving an ordinary continuation", async () => {
    const previous = useWorkbenchStore.getState();
    onTestFinished(() => useWorkbenchStore.setState(previous));
    const { write, saved } = await connectOutside();
    const locked = draft("codeBlock");
    const writable = draft("paragraph");
    const before = JSON.stringify(locked);
    useWorkbenchStore.setState({ workspaceMode: "generation", workbenchDocuments: [writable, locked], activeDocumentId: locked.id });
    const read = () => getDocumentSessionPort().readFullText();
    const text = read();
    for (const operation of ["append", "replace"]) {
      const reply = await write(operation, addition);
      expect.soft(reply).toMatchObject({ code: "document_read_only" });
      for (const lng of ["zh-CN", "en"] as const) {
        const message = buildToolErrorOutcome("nomi_document_edit", reply, lng).text;
        expect.soft(message).toContain(i18n.t("generationCommon.textDocument.unread", { lng }));
      }
      expect.soft(read()).toBe(text);
    }
    expect.soft(saved).not.toHaveBeenCalled();
    useWorkbenchStore.getState().setActiveDocumentId(writable.id);
    expect(read()).toBe(text);
    expect(await write("append", addition)).toMatchObject({ applied: true });
    expect(read()).toBe(text + "\n" + addition);
    expect(saved).toHaveBeenCalledOnce();
    useWorkbenchStore.getState().setActiveDocumentId(locked.id);
    expect(read()).toBe(text);
    expect(JSON.stringify(useWorkbenchStore.getState().workbenchDocuments[1])).toBe(before);
    expect(await write("replace_selection")).toMatchObject({ code: "document_position_unavailable" });
  });
});

function expectSafeRefusal(result: LaneToolOutcome) {
  expect(stored()).toEqual(script(original));
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(["document_position_unavailable", "surface_port_stale", "capability_target_stale", "capability_input_invalid"])
      .toContain(result.failure.code);
  }
}

describe('P0-A1 · write_script where="selection"', () => {
  it("rejects an unrecognised middle part instead of replacing a selection with only the two ends", async () => {
    const { editor } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    const before = getDocumentSessionPort().readState();
    const result = await writeScript(turn, { where: "selection", content: ["re", { text: "lost" }, "vised"] });
    expect.soft(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
    expect.soft(stored()).toEqual(script(original));
    expect.soft(getDocumentSessionPort().readState()).toEqual(before);
    expect(result).toMatchObject({ ok: false, failure: { code: "tool_arguments_invalid" } });

    const valid = await writeScript(turn, { where: "selection", content: ["re", "vi", "sed"] });
    expect(valid).toMatchObject({ ok: true, details: { applied: true } });
    expect(stored()).toEqual(script(rewritten));
  });

  it("replaces only the selected paragraph in creation", async () => {
    const { editor } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "range" } });
    const result = await writeScript(turn);
    expect(result).toMatchObject({ ok: true, details: { applied: true } });
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(rewritten);
    expect(stored()).toEqual(script(rewritten));
  });

  it.each(["storyboard", "generation", "preview"] as const)("does not touch a selection left behind when the turn is sent from %s", async (page) => {
    const { editor, host } = await selectMiddleParagraph();
    goTo(host, page);
    expect(getDocumentSessionPort().readState().anchor.kind).toBe("range");
    const turn = captureResidentSendContext(page, "Rewrite the selection", []);
    expect(turn.documentState.anchor).toEqual({ kind: "whole-document" });
    expectSafeRefusal(await writeScript(turn));
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  });

  it("preserves the script when the editor is already absent at capture", async () => {
    const { unmount } = await selectMiddleParagraph();
    await unmount();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "whole-document" } });
    expectSafeRefusal(await writeScript(turn));
  });

  it("does not turn a collapsed selection into an insertion", async () => {
    const { editor } = await selectMiddleParagraph();
    act(() => { editor.commands.setTextSelection(editor.state.selection.from); });
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.documentState.anchor.kind).toBe("cursor");
    expectSafeRefusal(await writeScript(turn));
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  });

  it("rejects a frozen selection after a revision change even if the text still matches", async () => {
    const { editor } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    const document = useWorkbenchStore.getState().workbenchDocuments[0];
    act(() => { useWorkbenchStore.setState({ workbenchDocuments: [{ ...document, updatedAt: document.updatedAt + 1 }] }); });
    expectSafeRefusal(await writeScript(turn));
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  });

  it("rejects a captured range if the editor unmounts before execution", async () => {
    const { unmount } = await selectMiddleParagraph();
    const turn = captureResidentSendContext("creation", "Rewrite the selection", []);
    expect(turn.context.target).toMatchObject({ kind: "document", anchor: { kind: "range" } });
    await unmount();
    const result = await writeScript(turn);
    expect(stored()).toEqual(script(original));
    expect(result).toMatchObject({ ok: false, failure: { code: "document_position_unavailable" } });
  });
});

/** Both ways in: the in-app Agent's write_script, and an outside Agent's write reaching the window. */
const entrances = ["in the app", "from outside"] as const;
async function openEntrance(entrance: (typeof entrances)[number]) {
  const outside = entrance === "from outside" ? await connectOutside() : undefined;
  return async (where: "cursor" | "selection" | "end", content: string): Promise<string> => {
    if (outside) {
      const reply = await outside.write({ cursor: "insert", selection: "replace_selection", end: "append" }[where], content) as { applied?: true; code: string };
      return reply.applied ? "applied" : reply.code;
    }
    const result = await writeScript(captureResidentSendContext("creation", "Write", []), { where, content });
    return result.ok ? "applied" : result.failure.code;
  };
}

it.each(entrances)("does not report an empty edit as applied %s", async (entrance) => {
  const { editor } = await selectMiddleParagraph();
  const write = await openEntrance(entrance);
  const before = getDocumentSessionPort().readState();
  const outcome = await write("selection", " \t\n ");
  expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
  expect(stored()).toEqual(script(original));
  expect(getDocumentSessionPort().readState()).toEqual(before);
  expect(outcome).toBe("capability_input_invalid");
});

describe('where="cursor" needs a cursor the creator can see', () => {
  it.each(entrances)("asked %s about a script nobody has clicked into: nothing changes; after a click it works", async (entrance) => {
    const { editor } = await openScript();
    const write = await openEntrance(entrance);
    for (const where of ["cursor", "selection"] as const) expect(await write(where, "new")).toBe("document_position_unavailable");
    expect(stored()).toEqual(script(original));
    clickInto(editor, 3);
    expect(await write("cursor", "new")).toBe("applied");
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe("panewra1\n\npara2\n\npara3");
  });

  it.each(entrances)("asked %s twice after one click, with a save in between: the second goes after the first", async (entrance) => {
    const { editor } = await openScript();
    const write = await openEntrance(entrance);
    clickInto(editor, 3);
    expect(await write("cursor", "one")).toBe("applied");
    await act(async () => { useWorkbenchStore.setState((state) => ({ workbenchDocuments: structuredClone(state.workbenchDocuments) })); });
    act(() => editor.view.dom.blur());
    expect(await write("cursor", "two")).toBe("applied");
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe("paonetwora1\n\npara2\n\npara3");
  });

  it.each(entrances)("asked %s to add at the end, a script nobody has clicked into takes it", async (entrance) => {
    const { editor } = await openScript();
    const write = await openEntrance(entrance);
    expect(await write("end", "new")).toBe("applied");
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(`${original}\n\nnew`);
  });

  it.each(entrances)("asked %s: the page fails to scroll to the new words, and the write still counts as written, once", async (entrance) => {
    const scroll = vi.fn(() => { throw new Error("cannot scroll"); });
    Object.assign(Element.prototype, { scrollIntoView: scroll });
    const reported: unknown[] = [];
    const report = (event: ErrorEvent) => { reported.push(event.error); };
    window.addEventListener("error", report);
    onTestFinished(() => { Reflect.deleteProperty(Element.prototype, "scrollIntoView"); window.removeEventListener("error", report); });
    const { editor } = await openScript();
    const write = await openEntrance(entrance);
    expect(await write("end", "new")).toBe("applied");
    // It did try, and failed out loud, after the answer had left.
    await vi.waitFor(() => expect(scroll).toHaveBeenCalledOnce());
    expect(reported).toEqual([new Error("cannot scroll")]);
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(`${original}\n\nnew`);
    expect(stored()).toEqual(script(`${original}\n\nnew`));
  });

  it("a cursor belongs to the script it was placed in, not to the next one opened", async () => {
    const { editor, host } = await openScript();
    clickInto(editor, 3);
    const first = useWorkbenchStore.getState().workbenchDocuments[0];
    const second = { ...first, id: "second", contentJson: script("other1\n\nother2") };
    const show = (id: string) => act(async () => { useWorkbenchStore.setState({ workbenchDocuments: [first, second], activeDocumentId: id }); });
    expect(getDocumentSessionPort().readState().anchor.kind).toBe("cursor");
    await show(second.id);
    expect(host.querySelector<TiptapEditorHTMLElement>(".tiptap")!.editor!.getText({ blockSeparator: "\n\n" })).toBe("other1\n\nother2");
    expect(getDocumentSessionPort().readState().anchor.kind).toBe("whole-document");
    await show(first.id);
    expect(getDocumentSessionPort().readState().anchor.kind).toBe("whole-document");
  });

  // The editor behind another page still reports the last cursor and selection; the creator cannot see either.
  it.each([
    ["the cursor", "insert", "para1\n\npara2\n\nnew\n\npara3"],
    ["the selection", "replace_selection", "para1\n\nnew\n\npara3"],
  ])("an outside Agent asks for %s while the creator is on the canvas: nothing changes; back on the script page it works", async (_label, operation, expected) => {
    const { editor, host } = await selectMiddleParagraph();
    if (operation === "insert") clickInto(editor, editor.state.selection.to);
    const { write, saved } = await connectOutside();
    const before = useWorkbenchStore.getState().workbenchDocuments;
    goTo(host, "generation");
    expect(await write(operation)).toMatchObject({ code: "document_position_unavailable" });
    expect(useWorkbenchStore.getState().workbenchDocuments).toBe(before);
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(original);
    expect(saved).not.toHaveBeenCalled();

    goTo(host, "creation");
    expect(await write(operation)).toMatchObject({ applied: true });
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(expected);
    expect(saved).toHaveBeenCalledOnce();
  });

  it("an outside Agent can still add at the end while the creator is on the canvas", async () => {
    const { editor, host } = await selectMiddleParagraph();
    const { write } = await connectOutside();
    goTo(host, "generation");
    expect(await write("append")).toMatchObject({ applied: true });
    expect(editor.getText({ blockSeparator: "\n\n" })).toBe(`${original}\n\nnew`);
  });
});

// | is the cursor, « » the selection. What is left of a split block keeps its own kind; plain words stay in their paragraph.
const SCENE = "## Scene two\n\nShe said **stay**.\n\n- wind\n- neon\n\n| Shot | Size |\n| --- | --- |\n| 2 | close |";
describe.each(entrances)("what a write asked %s leaves on the page", (entrance) => {
  it.each([
    ["a phrase inside a sentence", "# One\n\naa|bb\n\nend", "X", "# One\n\naaXbb\n\nend"],
    ["a paragraph after a finished one", "aa|\n\nend", "X", "aa\n\nX\n\nend"],
    ["a scene inside a sentence", "aa|bb\n\nend", SCENE, `aa\n\n${SCENE}\n\nbb\n\nend`],
    ["a paragraph before one", "|aa", "X", "X\n\naa"],
    ["a paragraph before a heading", "aa\n\n# |One\n\nbb", "X", "aa\n\nX\n\n# One\n\nbb"],
    ["a scene before a heading", "# |One\n\naa", SCENE, `${SCENE}\n\n# One\n\naa`],
    ["a word for another", "# One\n\naa«bb»cc", "X", "# One\n\naaXcc"],
    ["the words of a heading", "# «One»\n\naa", "X", "# X\n\naa"],
    ["a word for a scene", "aa«bb»cc", SCENE, `aa\n\n${SCENE}\n\ncc`],
    ["half a heading and half a paragraph for a scene", "# On«e\n\naa»bb\n\nend", SCENE, `# On\n\n${SCENE}\n\nbb\n\nend`],
    ["half a heading and half a paragraph for a sentence", "# On«e\n\naa»bb\n\nend", "X", "# On\n\nXbb\n\nend"],
    ["a heading and half a paragraph for a scene", "# «One\n\naa»bb", SCENE, `${SCENE}\n\nbb`],
    ["a heading and its paragraph for a scene", "# «One\n\naa»\n\nend", SCENE, `${SCENE}\n\nend`],
    ["a heading and its paragraph for a paragraph", "# «One\n\naa»\n\nend", "X", "X\n\nend"],
    ["two half paragraphs for a sentence", "aa«bb\n\ncc»dd", "X", "aaXdd"],
    ["two half paragraphs for two", "aa«bb\n\ncc»dd", "X\n\nY", "aaX\n\nYdd"],
  ])("%s, and one undo brings the script back", async (_label, marked, content, expected) => {
    const { editor } = await openScript(marked.replace(/[|«»]/g, ""));
    const at: Record<string, number> = {};
    editor.schema.nodeFromJSON(script(marked)).descendants((node, pos) => {
      for (const [index, char] of [...(node.text ?? "")].entries()) if ("|«»".includes(char)) at[char] = pos + index;
    });
    const before = editor.getJSON();
    if (at["|"]) clickInto(editor, at["|"]);
    else clickInto(editor, at["«"], at["»"] - 1);
    const write = await openEntrance(entrance);
    expect(await write(at["|"] ? "cursor" : "selection", content)).toBe("applied");
    expect(editor.getJSON()).toEqual(editor.schema.nodeFromJSON(script(expected)).toJSON());
    act(() => { editor.commands.undo(); });
    expect(editor.getJSON()).toEqual(before);
  });
});

it("replacing the whole script does not turn a paragraph into the old heading", async () => {
  const { editor } = await openScript("# One");
  expect(await (await connectOutside()).write("replace", "X")).toMatchObject({ applied: true });
  expect(editor.getJSON()).toEqual(script("X"));
});
