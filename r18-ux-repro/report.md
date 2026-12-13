# Round 18 §2 Read-Only Repro & Root-Cause Report

> **Mode**: Strictly read-only (`git status` clean, 0 repository edits, 0 commits).  
> **Harness**: Real Electron (`tests/ux/ui.mjs`, `1280x800`, light theme, `zh-CN` & `en`, isolated profiles) built on current `origin/main` (`pnpm run build`).

---

## Summary Table

| Item | Real-Window Status | Root Cause Summary | Evidence PNG(s) |
|---|---|---|---|
| **A. Auto-arrange canvas breaks group frames** | **Reproduced** | `tidyCanvasLayout` / `tidyCategory` ignores `groups` and `frameBounds`, placing nodes flatly while `unionFrameBounds` keeps/stretches stationary frames over unrelated outside nodes | [a-before-arrange.png](a-before-arrange.png), [a-after-arrange.png](a-after-arrange.png) |
| **B. Feedback input box is 1 line** | **Reproduced (`zh-CN` & `en`)** | `FeedbackReportCard` renders single-line `DesignTextInput` (`<input type="text">`) instead of existing design-system `DesignTextarea` (`autosize = true`) | [b-before-feedback-zh.png](b-before-feedback-zh.png), [b-before-feedback-en.png](b-before-feedback-en.png) |
| **C1. Image node selection shows duplicate connection handle** | **Reproduced** | Selecting an image node that is the sole member of an expanded group satisfies `resolveSelectedGroupId`, projecting a synthetic `kind: 'image'` group-port node alongside `primarySelection`; both receive `magnetic` affordances and render duplicate left/right `+` rings | [c1-image-node-duplicate-handle.png](c1-image-node-duplicate-handle.png) |
| **C2. Creation right-side Nomi panel cannot be dragged** | **Intentional by design (`dock` mode)** | Creation defaults to `placement: 'dock'` inside `CreationWorkspace`'s CSS Grid (`AssistantPane`); header move-drag (`shell-agent-drag-handle` + `<Rnd>`) is gated strictly to `form === 'float'`. Left-edge width-resizing (`[data-assistant-resize]`) and switching to `float` (`[data-agent-form-to="float"]`) work as designed | [c2-creation-right-panel.png](c2-creation-right-panel.png) |

---

## A. Auto-Arrange Canvas Breaks Group Frames

### Real-Window Reproduction (`zh-CN`, `1280x800`)
- **BEFORE (`a-before-arrange.png`)**:
  - Three nodes on canvas (`fit-view` 77%):
    - Left standalone image node (`gen-v2-image-mxm7bxbf-g7gz`) at `rect: { x: 124.0, y: 292.6, width: 260.8, height: 260.8 }` (outside group).
    - Center image node (`gen-v2-image-mxm7awat-m1cn`) at `rect: { x: 477.3, y: 278.0, width: 260.8, height: 260.8 }` inside an Ocean-colored group frame (`rect: { x: 438.5, y: 225.9, width: 337.6, height: 348.3 }`, header `1 个`).
    - Right standalone video node (`gen-v2-video-mxm7bzid-o03y`) at `rect: { x: 885.8, y: 348.6, width: 322.2, height: 181.1 }` (outside group).
- **AFTER clicking tidy (`[data-view-option="tidy"]`, `a-after-arrange.png`)**:
  - Member image node moved left to `{ x: 246.7, y: 347.1 }`, stretching the colored group frame horizontally (`rect: { x: 228.3, y: 244.3, width: 547.8, height: 382.0 }`) because `unionFrameBounds` anchors to the un-updated `group.frameBounds` on the right (`right: 776.1`).
  - Outside standalone image node (`gen-v2-image-mxm7bxbf-g7gz`) was placed at `{ x: 556.7, y: 347.1, width: 260.8, height: 260.8 }`—its center `(687.1, 477.5)` is **physically inside the colored blue group frame** (`228.3..776.1`, `244.3..626.3`), while the group header still reports `1 个` (persisted `nodeIds` vs visual geometric containment diverge).

### Exact `file:line` Root Cause
1. **`src/workbench/generationCanvas/store/tidyCanvasLayout.ts:12-21, 42-46`**:
   - `TidyNode` has no group membership fields, and `tidyCanvasLayout(nodes, edges, targetAspect)` accepts no `groups` or `frameBounds`.
2. **`src/workbench/generationCanvas/store/tidyCanvasLayout.ts:98-133, 148-204`**:
   - Only `meta.sourceNodeId` derivation chains and graph connectivity (`graphDepth`, `reachableShotIndex`) are grouped; `flowGrid(withChildren(materials), ...)` and `flowGrid(withChildren(mains), ...)` assign flat coordinates per node.
3. **`src/workbench/generationCanvas/store/canvasNodeActions.ts:336-363`**:
   - `tidyCategory(categoryId, targetAspect)` filters only `catNodes` and `catEdges` (L338-341), invokes `tidyCanvasLayout` (L342), and mutates only `node.position` (L351-354) + emits `canvas.node.moved` (L357-362).
   - It never reads `state0.groups`, never shifts `group.frameBounds`, and never emits `canvas.group.updated`.
4. **`src/workbench/generationCanvas/components/generationCanvasGeometry.ts:74-96` & `src/workbench/generationCanvas/model/canvasFrameBounds.ts:50-84`**:
   - `getCanvasGroupBoxes` renders each expanded group frame as `unionFrameBounds(group.frameBounds, frameBoundsFromMembers(members))` ("grow-only, never shrink").
   - When `tidyCategory` moves members away from `group.frameBounds` and places ungrouped nodes into the `[ORIGIN_X=160, ORIGIN_Y=160]..` grid, stationary `group.frameBounds` + stretched `unionFrameBounds` swallow outside nodes and/or detach members from their drawn frame.
5. **Production Callers (`tidyCategory` / `tidyCanvasLayout`)**:
   - Bottom navigation button: `src/workbench/generationCanvas/components/CanvasNavigationStack.tsx:147-150` -> `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowOverlays.tsx:218` -> `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx:739`
   - Keyboard shortcut (`Alt+Shift+F` / `⌥⇧F`): `src/workbench/generationCanvas/components/useCanvasShortcuts.ts:190-193` -> `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx:604`
   - Hook wrapper: `src/workbench/generationCanvas/components/useTidyCanvas.ts:10, 21-29`
   - Agent tool (`tidy_canvas`): `src/workbench/generationCanvas/agent/applyCanvasToolCall.ts:738-751`
   - Existing intact reference implementations: `src/workbench/generationCanvas/store/canvasGroupMoveActions.ts:23-77` (`moveGroupNodes` shifts members + `group.frameBounds` atomically and emits both node & group events); `src/workbench/generationCanvas/model/groupArrange.ts:16-66` (`arrangeGroupNodes` handles intra-group layout).

### Property-Test & RED Counterexample Specification
- **Property-Test Spec (`random canvas x auto-arrange`)**:
  - Generate randomized initially non-overlapping canvases varying: groups (`0..4`, covering expanded, collapsed, and empty frames), members per group (`1..5`), standalone nodes, edges, `shotIndex`, `meta.sourceNodeId` slices, and `targetAspect` (`0.8..4.0`).
  - After `tidyCategory(categoryId, targetAspect)` runs:
    1. **Persisted membership invariant**: every `group.nodeIds` and `node.groupId` before == after.
    2. **Geometric membership invariant**: for every expanded group box, `{ n.id | frameContainsNodeCenter(renderedBox(group), rect(n)) }` (`src/workbench/generationCanvas/components/canvasPointerGestureModel.ts:135-142`) before == after (no outside node moves into any frame; no member moves out of its frame).
    3. **Whole-group rigid translation invariant**: every member of a group and `group.frameBounds` translate by an identical `(dx, dy)`, preserving relative pairwise member offsets and `frameBounds.{w, h}`.
    4. **Non-overlap invariant**: rendered group boxes (`getCanvasGroupBoxes`) and ungrouped node footprints do not overlap pairwise.
    5. **Non-triviality & undo invariant**: scattered layouts actually change coordinates, other categories remain untouched, and `undo()` restores pre-tidy positions and `frameBounds`.
- **RED Counterexample Spec (removing whole-group handling fails)**:
  - Deterministic 3-node fixture (`340x340` image nodes, `targetAspect = 4`):
    - Group `G`: `nodeIds: ['A', 'B']`, `frameBounds: { x: 2000, y: 2000, w: 600, h: 1050 }`.
    - `A` at `(2100, 2100)` (`shotIndex: 1`), `B` at `(2100, 2600)` (`shotIndex: 3`), ungrouped `X` at `(0, 0)` (`shotIndex: 2`).
  - Without whole-group handling (`tidyCanvasLayout` on flat nodes): `A -> (160, 160)`, `X -> (564, 160)`, `B -> (968, 160)`, while `G.frameBounds` remains `{ x: 2000, y: 2000, w: 600, h: 1050 }`.
  - Rendered box becomes `{ x: 136, y: 92, w: 2464, h: 2958 }`: geometric membership mutates from `{A, B}` to `{A, B, X}` (and `B - A` offset mutates from `(0, 500)` to `(808, 0)`), failing both membership and whole-group layout invariants.

---

## B. Feedback Input Box Is Only 1 Line

### Real-Window Reproduction (`zh-CN` & `en`, `1280x800`)
- **`b-before-feedback-zh.png` (`zh-CN`)** & **`b-before-feedback-en.png` (`en`)**:
  - Path: Settings -> About -> Feedback -> Tell us one thing (`FeedbackShareContent` -> `FeedbackReportCard`).
  - Live DOM probe on `[data-feedback-note]` in both locales:
    - `tagName: "INPUT"`, `type: "text"`
    - `rect: { x: 463, y: 318.625, width: 542, height: 36 }`, `clientHeight: 34`, `scrollHeight: 34`
    - `zh-CN`: `scrollWidth: 661 > clientWidth: 540` (leading text clipped off-left on a single line)
    - `en`: `scrollWidth: 939 > clientWidth: 540` (leading text clipped off-left on a single line)

### Exact `file:line` Current vs Target Specification (For Mac Approval)
- **Current single-line `<input>`**:
  - `src/ui/community/FeedbackReportCard.tsx:4`: imports `DesignTextInput` from `'../../design'`.
  - `src/ui/community/FeedbackReportCard.tsx:287-293`: renders `<DesignTextInput data-feedback-note placeholder={t('feedbackReport.notePlaceholder')} value={note} onChange={(event) => setNote(event.currentTarget.value)} maxLength={1000} />`.
  - `src/design/forms.tsx:29-31`: `DesignTextInput` wraps Mantine `<TextInput>` (single-line `<input>`).
  - Shared across both entry points: embedded Settings -> About (`src/ui/community/FeedbackShareContent.tsx:158-165`) and standalone modal (`src/ui/community/FeedbackShareHost.tsx:46-80`).
- **Existing design-system auto-growing multi-line textarea (reuse, do NOT create a new component)**:
  - **`DesignTextarea`** in **`src/design/forms.tsx:20, 33-35`** (re-exported in `src/design/index.ts:19, 27`, documented in `src/design/README.md:19`):
    ```tsx
    export function DesignTextarea({ className, radius = 'sm', autosize = true, ...props }: DesignTextareaProps): JSX.Element {
      return <Textarea {...props} autosize={autosize} className={cn('text-body-sm', className)} radius={radius} />
    }
    ```
  - `DesignTextarea` already enables `autosize = true` by default (Mantine `<Textarea>`) and exposes `minRows` / `maxRows` via `DesignTextareaProps` (`TextareaProps`).
  - Existing production `DesignTextarea` callers in `src/ui/onboarding/`: `CapabilityModeEditor.tsx:595-603` and `CustomCallEditor.tsx:642-650` (both explicitly pass `autosize={false} rows={3} resize="vertical"`). Note: `src/workbench/ai/composer/AutoGrowTextarea.tsx:10` is a workbench-internal prompt textarea (`StoryboardAnchorRow.tsx:257`), not a design-system component in `src/design/`.
  - `src/devlab/designLab/primitivesForms/states/01-inputs.tsx:160-165` also notes that the prior feedback form used `DesignTextarea` with `autosize` + `minRows` / `maxRows`.
- **Proposed target replacement**:
  - Import `DesignTextarea` instead of `DesignTextInput` at `src/ui/community/FeedbackReportCard.tsx:4`, and replace L287-293 with:
    ```tsx
    <DesignTextarea
      data-feedback-note
      placeholder={t('feedbackReport.notePlaceholder')}
      value={note}
      onChange={(event) => setNote(event.currentTarget.value)}
      minRows={3}
      maxRows={8}
      maxLength={1000}
    />
    ```
  - Sizing rationale: `minRows={3}` gives clear multi-line affordance from initial render without bloating the modal/settings card; `autosize` (default `true`) grows smoothly up to `maxRows={8}` before scrolling internally; `maxLength={1000}` matches the IPC/backend limit (`electron/feedback/feedbackReport.ts:38, 82-86, 260`).
  - Test selector impact when implementing B: `tests/ux/feedback-delivery.walk.mjs:228` currently matches `input[data-feedback-note], [data-feedback-note] input` and will need to include `textarea`.

---

## C. Read-Only Analysis (Zero Code Edits)

### C1. Image Node Selection Shows a Duplicate Connection Handle
- **Real-Window Reproduction (`c1-image-node-duplicate-handle.png`)**:
  - On a selected standalone image node (control check in the live window), React Flow renders 1 left `+` handle (`source-left` at `x: 478.6`) and 1 right `+` handle (`source-right` at `x: 873.6`)—this left+right pair is intentional because image nodes accept inputs (`models`) and provide outputs (`electron/shared/canvas/edgeAdmission.ts:24`, `src/workbench/generationCanvas/nodes/registry.ts:148-161`, `src/workbench/generationCanvas/model/generationNodeKinds.ts:119-122`).
  - **Duplicate handle bug reproduced (`c1-image-node-duplicate-handle.png`)**: when a single image node inside a **1-member expanded group frame** (created by drawing a frame around 1 node via `F`, or after removing other members from a frame) is selected:
    - **4 visible `+` handles** render simultaneously on the real canvas (two on the left, two on the right):
      - Image node `source-left` (`x: 478.6, y: 281`) and `source-right` (`x: 873.6, y: 281`)
      - Group port `source-left` (`x: 428.0, y: 270`) and `source-right` (`x: 923.0, y: 270`)
- **Exact `file:line` Root Cause**:
  1. `src/workbench/generationCanvas/model/selectedGroup.ts:18-26` (`resolveSelectedGroupId`): marks a group selected whenever `selectedNodeIds` equals all existing members of any non-empty group (`members.length > 0 && members.length === selected.size && members.every(...)`). A 1-member group matches when its single image node is selected.
  2. `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx:194-203` + `src/workbench/generationCanvas/reactFlow/groupConnectionPorts.ts:26-41` (`projectGroupConnectionPorts`): whenever `selectedGroupId` refers to an expanded group, a synthetic `kind: 'image'` group-port node (`withGroupPort(..., { groupId, selected: true })`) is appended to `flowNodes` alongside the visible image node.
  3. `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowAdapter.ts:145-146`: the selected image node independently receives `primarySelection = true`.
  4. `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowVisualContract.ts:91-103` (`resolveGenerationFlowConnectionAffordance`):
     - Line 99 grants `magnetic` to the selected `groupPort` on both `left` and `right`.
     - Lines 100-102 independently grant `magnetic` to the `primarySelection` image node on both `left` and `right`.
  5. `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx:385-390`: both the image node and the group-port node mount `GenerationFlowConnectionHandle` (`type="source"`, `affordance="magnetic"`), producing duplicate visible `+` rings on both sides of the card.
  - Coverage gap: `src/workbench/generationCanvas/model/selectedGroup.test.ts:19-22` tests selecting 1 member of a **2-member** group (`['a']` of `['a', 'b']`) and never tests a 1-member group.
  - Other handle mechanisms checked and ruled out for single-node selection: `target` handles (`GenerationCanvasReactFlowNodes.tsx:338-343`, `generationCanvasReactFlow.css:120-125`) are `1px`, `opacity: 0`; `NodeHoverTimelineHandle` (`BaseGenerationNode.tsx:181`, `NodeFloatingToolbar.tsx:249-268`) is hidden when the single-selection floating toolbar is mounted (`group-has-[[data-node-floating-toolbar]]/node:hidden`); `NodeResizeHandles` (`CardCommon.tsx:496-532`) and `NodeResizer` (`GenerationCanvasReactFlowNodes.tsx:297-312`, `generationCanvasReactFlow.css:59-70, 107-109`) are transparent.

### C2. Creation Page Right-Side Nomi Panel Cannot Be Dragged
- **Verdict**: **Intentionally disabled (docked-by-design) for free header-dragging in Creation mode.** Horizontal width-resizing via the left separator and switching to the draggable floating window (`float` form) are both implemented and working.
- **Real-Window Verification (`c2-creation-right-panel.png`, `zh-CN`, `1280x800`)**:
  - Initial Creation state: `[data-shell-agent-layer]` has `data-agent-form="dock"`, header has `hasDragHandle: false` (no `shell-agent-drag-handle`), `[data-v4-panel]` rect is `{ x: 882, y: 44, width: 390, height: 748 }`, left resize separator `[data-assistant-resize]` is at `{ x: 874, y: 44, width: 8, height: 748 }`, and float switch `[data-agent-form-to="float"]` is present in the header.
  - Dragging the panel header `(1020, 68) -> (820, 180)` left `[data-v4-panel]` at `{ x: 882, y: 44, width: 390, height: 748 }` (0 px movement).
  - Dragging the left separator `[data-assistant-resize]` `(878, 400) -> (818, 400)` resized `[data-v4-panel]` from `width: 390` to `width: 450` (`{ x: 822, y: 44, width: 450, height: 748 }`).
- **Exact `file:line` Implementation Proof**:
  - `src/ui/app-shell/shell/agentFormStore.ts:50-56`: `AGENT_FORM_DEFAULTS.creation` is `{ placement: 'dock', collapsed: false }`.
  - `src/workbench/WorkbenchShell.tsx:230-235, 301-303, 356-361`: mounts `CreationWorkspace` with `agentDockRefs.creation` and `ShellAgentHost` (`surface="creation"`).
  - `src/workbench/creation/CreationWorkspace.tsx:16, 28-40`: places `<AssistantPane dockRef={agentDockRef} collapsed={aiCollapsed} />` in the CSS Grid right column via `assistantDockColumns(width)`.
  - `src/ui/app-shell/shell/ShellAgentHost.tsx:307-318, 326, 383-392`:
    - Line 317 passes `dragHandleClassName: cn(DRAG_HANDLE, 'cursor-move')` **only when `form === 'float'`**.
    - Lines 326 & 180-203 mount `<Rnd>` (`AgentFloat`, draggable + resizable floating window) **only when `form === 'float'`**.
    - Lines 383-392 portal the panel directly into `dockTarget` (`AssistantPane`) when `form === 'dock'`.
    - Lines 69-144 (`FormSwitch`, `data-agent-form-to="float"`) allow explicitly switching to `float` mode where header dragging is active.
  - `src/workbench/ai/v4/AgentPanelV4Panel.tsx:439`: applies `headerSlot?.dragHandleClassName` on `<header>` only when provided.
  - `src/workbench/AssistantPane.tsx:55-81`: implements the 8px left-gutter vertical resize separator (`[data-assistant-resize]`, L64-79), clamped by `src/workbench/assistantWidthBounds.ts:19-48` (`[300, min(600, viewportWidth - 760)]`; narrow mode `< 1060px` disables docking per `agentFormStore.ts:146-156` and `agentFormViewStore.ts:15-19`).
- **Design Documentation Citations**:
  - `docs/plan/2026-10-08-shell-redesign.md:53, 67-68, 135`: Creation workspace defaults to Agent docked in its right grid column; free dragging/resizing via `react-rnd` (`drag grip`) belongs exclusively to the `float` form (`CanvasAgent`).
  - `docs/design/2026-09-10-creation-workspace-columns.md:72`: specifies `AssistantPane` owns docking and width-resizing in Creation's 3-column layout.
  - `docs/design/nomi-design-system.md:1280-1282`: formally separates the three Agent forms: collapsed (`IconLayoutSidebarRightCollapse`), draggable/resizable float (`IconPictureInPicture`), and right-docked (`IconLayoutSidebarRight`).
