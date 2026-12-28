import crypto from "node:crypto";

import {
  SURFACE_PORT_BINDING_VERSION,
  sameSurfaceFrameOwner,
  sameSurfacePortBindingWire,
  type SurfacePortBindingWire,
  SurfacePortWireError,
  type SurfaceSuspensionWire,
} from "../shared/surfacePortBinding";
import type { ProjectBinding } from "../shared/projectBinding";
import { sameCommittedProjectSelection } from "../shared/projectBinding";
import type { WorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";

export { SURFACE_PORT_BINDING_VERSION };

/** 主进程这一侧抛的端口失败；带哪几格由 `SurfacePortWireError` 一处定。 */
export class SurfacePortError extends SurfacePortWireError {
  constructor(failure: ConstructorParameters<typeof SurfacePortWireError>[0]) {
    super(failure);
    this.name = "SurfacePortError";
  }
}

const issuedCanvasReadSurfaceRegistries = new WeakSet<object>();

export function assertCanvasReadSurfaceRegistry(value: unknown): asserts value is CanvasReadSurfaceRegistry {
  if (!value || typeof value !== "object" || !issuedCanvasReadSurfaceRegistries.has(value)) {
    throw new SurfacePortError("surface_owner_mismatch");
  }
}

export type CommittedSurfaceProjectSelection = Readonly<
  ProjectBinding & {
    canonicalRootDigest: string;
  }
>;

export type SurfaceOwnerDescriptor = Readonly<{
  contents: object;
  frame: object;
  webContentsId: number;
  processId: number;
  frameRoutingId: number;
  origin: string;
  isLive: () => boolean;
}>;

declare const surfaceOwnerEvidenceBrand: unique symbol;
export type SurfaceOwnerEvidence = Readonly<{
  readonly [surfaceOwnerEvidenceBrand]: never;
}>;

export type SurfaceOwnerAuthorityState = Readonly<{
  resolve(owner: unknown): SurfaceOwnerDescriptor;
}>;

export type SurfaceOwnerAuthority = Readonly<{
  capture(descriptor: SurfaceOwnerDescriptor): SurfaceOwnerEvidence;
}>;

export type SurfaceOwnerAuthorityRuntime = SurfaceOwnerAuthority & SurfaceOwnerAuthorityState;

export function createSurfaceOwnerAuthority(): SurfaceOwnerAuthorityRuntime {
  const owners = new WeakMap<object, SurfaceOwnerDescriptor>();
  return Object.freeze({
    capture(descriptor: SurfaceOwnerDescriptor): SurfaceOwnerEvidence {
      const normalized: SurfaceOwnerDescriptor = Object.freeze({
        contents: descriptor.contents,
        frame: descriptor.frame,
        webContentsId: requiredPositiveInteger(descriptor.webContentsId),
        processId: requiredPositiveInteger(descriptor.processId),
        frameRoutingId: requiredPositiveInteger(descriptor.frameRoutingId),
        origin: requiredString(descriptor.origin),
        isLive: descriptor.isLive,
      });
      const evidence = Object.freeze({}) as SurfaceOwnerEvidence;
      owners.set(evidence, normalized);
      return evidence;
    },
    resolve(owner: unknown): SurfaceOwnerDescriptor {
      if (!owner || typeof owner !== "object") throw new SurfacePortError("surface_owner_mismatch");
      const descriptor = owners.get(owner);
      if (!descriptor) throw new SurfacePortError("surface_owner_mismatch");
      return descriptor;
    },
  });
}

declare const surfaceSuspensionBrand: unique symbol;
export type SurfaceSuspension = Readonly<
  SurfaceSuspensionWire & {
    readonly [surfaceSuspensionBrand]: never;
  }
>;

declare const surfacePortBindingBrand: unique symbol;
export type SurfacePortBinding = Readonly<
  Omit<SurfacePortBindingWire, "binding"> & {
    binding: ProjectBinding;
    readonly [surfacePortBindingBrand]: never;
  }
>;

declare const capturedCanvasReadPortBrand: unique symbol;
export type CapturedCanvasReadPort = Readonly<{
  readonly [capturedCanvasReadPortBrand]: never;
}>;

export type CapturedCanvasReadPortDispatch = Readonly<{
  owner: SurfaceOwnerDescriptor;
  binding: SurfacePortBinding;
  /** null is a non-session project read; renderer session actions always carry cancellation. */
  sessionSignal: AbortSignal | null;
}>;

export type VerifiedCanvasReadProjectTarget = Readonly<{
  binding: ProjectBinding;
  canonicalRootDigest: string;
}>;

declare const projectSurfaceSessionBrand: unique symbol;
/** Main-issued window/project identity. It contains no renderer transport. */
export type ProjectSurfaceSession = Readonly<{ readonly [projectSurfaceSessionBrand]: never }>;
export type VerifiedProjectSurfaceSession = Readonly<VerifiedCanvasReadProjectTarget & {
  sessionId: string;
  signal: AbortSignal;
}>;

type ProjectSessionState = {
  handle: ProjectSurfaceSession;
  owner: SurfaceOwnerEvidence;
  descriptor: SurfaceOwnerDescriptor;
  identity: VerifiedProjectSurfaceSession;
  controller: AbortController;
};

export type CanvasReadSurfaceRegistry = Readonly<{
  openProjectSession(owner: SurfaceOwnerEvidence, binding: ProjectBinding): ProjectSurfaceSession;
  resolveProjectSession(session: ProjectSurfaceSession): VerifiedProjectSurfaceSession;
  verifyProjectSession(session: ProjectSurfaceSession): Promise<VerifiedProjectSurfaceSession>;
  assertProjectSessionOwner(session: ProjectSurfaceSession, owner: SurfaceOwnerEvidence): void;
  captureProjectSessionPort(session: ProjectSurfaceSession): CapturedCanvasReadPort;
  revokeProjectSession(session: ProjectSurfaceSession): void;
  suspend(owner: SurfaceOwnerEvidence, input: Readonly<{ surfaceInstanceId: string }>): SurfaceSuspension;
  /**
   * 「为了打开而读盘」的唯一入口：先登记这次交接打开的是哪个项目，再读盘——没登记就读不到盘。
   * 读到 null 或读盘失败 = 这次没打开成，登记随之作废；读成的登记留到 commit、交还或被下一次打开顶掉。
   */
  readForOpening<T>(
    owner: SurfaceOwnerEvidence,
    input: Readonly<{ projectId: string; suspension: SurfaceSuspension }>,
    read: () => Promise<T | null>,
  ): Promise<T | null>;
  /** 外部写盘前问的那一句：这个项目此刻开着、正在打开，还是没在窗口里。 */
  projectPresence(projectId: string): ProjectPresence;
  /** 此刻的登记版本；登记每变一次就加一。配合 waitForLifecycleChange 用，漏不掉中间那次变化。 */
  lifecycleVersion(): number;
  /** 等到登记版本不再是 `since`；`signal` 中止就提前返回（由调用方决定中止意味着什么）。 */
  waitForLifecycleChange(since: number, signal: AbortSignal): Promise<void>;
  /** 提交的必须正是 readForOpening 登记过的那个项目。 */
  commitCanvasRead(
    owner: SurfaceOwnerEvidence,
    input: Readonly<{ projectId: string; suspension: SurfaceSuspension }>,
  ): Promise<SurfacePortBinding>;
  release(owner: SurfaceOwnerEvidence, input: Readonly<{ authority: SurfaceSuspension | SurfacePortBinding }>): void;
  invalidateOwner(owner: SurfaceOwnerEvidence): void;
  resolveSuspensionWire(owner: SurfaceOwnerEvidence, suspension: unknown): SurfaceSuspension;
  resolveBindingWire(owner: SurfaceOwnerEvidence, binding: unknown): SurfacePortBinding;
  resolveReleaseWire(owner: SurfaceOwnerEvidence, authority: unknown): SurfaceSuspension | SurfacePortBinding;
  captureCanvasReadPort(owner: SurfaceOwnerEvidence, binding: unknown): CapturedCanvasReadPort;
  captureCommittedCanvasReadPort(target: VerifiedCanvasReadProjectTarget): CapturedCanvasReadPort | null;
  resolveCapturedCanvasReadPort(captured: CapturedCanvasReadPort): CapturedCanvasReadPortDispatch;
  assertCanvasReadPortReply(captured: CapturedCanvasReadPort, binding: unknown): Promise<SurfacePortBinding>;
  getCommittedProjectSelection(): CommittedSurfaceProjectSelection | null;
}>;

export type ProjectPresence = "open" | "opening" | "closed";

type LifecycleState = {
  epoch: number;
  owner: SurfaceOwnerEvidence;
  ownerDescriptor: SurfaceOwnerDescriptor;
  surfaceInstanceId: string;
  suspension: SurfaceSuspension;
  status: "suspended" | "committing" | "committed";
  /** 这次交接正在打开的项目；readForOpening 每读一次登记一份，读不成就清掉自己那份。 */
  opening: Readonly<{ projectId: string; resolve?: () => Promise<WorkspaceProjectIdentity> }> | null;
  binding: SurfacePortBinding | null;
  selection: CommittedSurfaceProjectSelection | null;
};

type CapturedState = Readonly<{
  epoch: number;
  owner: SurfaceOwnerEvidence;
  binding: SurfacePortBinding;
  sessionSignal: AbortSignal | null;
}>;

type ReleasedState = Readonly<{
  owner: SurfaceOwnerEvidence;
  ownerDescriptor: SurfaceOwnerDescriptor;
  authority: SurfaceSuspension | SurfacePortBinding;
}>;

function requiredString(value: unknown): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new SurfacePortError("surface_port_stale");
  return normalized;
}

function requiredPositiveInteger(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new SurfacePortError("surface_owner_mismatch");
  return Number(value);
}

/**
 * 这几份比对只从 owner import（`shared/surfacePortBinding.ts` / `shared/projectBinding.ts`），本文件不再各列一遍字段。
 */
export const sameOwner = sameSurfaceFrameOwner;

const sameProjectSelection = (
  selection: CommittedSurfaceProjectSelection,
  identity: WorkspaceProjectIdentity,
): boolean => sameCommittedProjectSelection(selection, identity);

const sameVerifiedTarget = (
  selection: CommittedSurfaceProjectSelection,
  target: VerifiedCanvasReadProjectTarget,
): boolean => sameCommittedProjectSelection(selection, {
  ...target.binding,
  canonicalRootDigest: target.canonicalRootDigest,
});

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function sameSuspensionWire(value: unknown, suspension: SurfaceSuspension): boolean {
  const candidate = record(value);
  return Boolean(
    candidate &&
    candidate.version === suspension.version &&
    candidate.suspensionId === suspension.suspensionId &&
    candidate.surfaceInstanceId === suspension.surfaceInstanceId &&
    candidate.portRevision === suspension.portRevision &&
    candidate.nonce === suspension.nonce,
  );
}

// C2：维度不在这里列了，交给 owner 的 `sameSurfacePortBindingWire`（三层同一份）。
// 本函数只剩它自己那一半职责：入参是 `unknown`（来自线上），先确认它长得像一份绑定线格式，
// 再交给 owner 逐维比。形状校验与身份比对是两件事，混在一起写就是三层各抄一遍的起点。
function sameBindingWire(value: unknown, binding: SurfacePortBinding): boolean {
  const candidate = record(value);
  if (!candidate || !record(candidate.binding)) return false;
  return sameSurfacePortBindingWire(candidate as unknown as SurfacePortBindingWire, binding);
}

function freezeProjectBinding(identity: WorkspaceProjectIdentity): ProjectBinding {
  if (!Number.isSafeInteger(identity.projectGeneration) || identity.projectGeneration < 1) {
    throw new SurfacePortError("project_identity_unavailable");
  }
  return Object.freeze({
    projectId: requiredString(identity.projectId),
    immutableProjectUuid: requiredString(identity.immutableProjectUuid),
    projectGeneration: identity.projectGeneration,
  });
}

function freezeSelection(identity: WorkspaceProjectIdentity): CommittedSurfaceProjectSelection {
  return Object.freeze({
    ...freezeProjectBinding(identity),
    canonicalRootDigest: requiredString(identity.canonicalRootDigest),
  });
}

export function createCanvasReadSurfaceRegistry(
  input: Readonly<{
    ownerAuthority: SurfaceOwnerAuthorityRuntime;
    resolveProjectIdentity(projectId: string): Promise<WorkspaceProjectIdentity>;
    prepareOpenedIdentity?: (projectId: string, opened: unknown) => () => Promise<WorkspaceProjectIdentity>;
    randomId?: () => string;
    onCommittedProjectChanged?: (selection: CommittedSurfaceProjectSelection | null) => void;
  }>,
): CanvasReadSurfaceRegistry {
  const randomId = input.randomId ?? (() => crypto.randomUUID());
  const issuedSuspensions = new WeakSet<object>();
  const issuedBindings = new WeakSet<object>();
  const captures = new WeakMap<object, CapturedState>();
  const sessions = new WeakMap<object, ProjectSessionState>();
  let activeSession: ProjectSessionState | null = null;
  let current: LifecycleState | null = null;
  let lastReleased: ReleasedState | null = null;
  let epoch = 0;
  let portRevision = 0;

  let lifecycleVersion = 0;
  const lifecycleWaiters = new Set<() => void>();

  const publishSelection = (selection: CommittedSurfaceProjectSelection | null): void => {
    input.onCommittedProjectChanged?.(selection);
  };

  const announceLifecycleChange = (): void => {
    lifecycleVersion += 1;
    const waiting = [...lifecycleWaiters];
    lifecycleWaiters.clear();
    for (const wake of waiting) wake();
  };

  const clearCurrent = (): void => {
    current = null;
    announceLifecycleChange();
    const previous = activeSession;
    activeSession = null;
    previous?.controller.abort();
    publishSelection(null);
  };

  const ownerDescriptor = (owner: SurfaceOwnerEvidence): SurfaceOwnerDescriptor => {
    const descriptor = input.ownerAuthority.resolve(owner);
    if (!descriptor.isLive()) throw new SurfacePortError("surface_port_unavailable");
    return descriptor;
  };

  const requireCurrentOwner = (owner: SurfaceOwnerEvidence): LifecycleState => {
    if (!current) throw new SurfacePortError("surface_port_unavailable");
    const descriptor = ownerDescriptor(owner);
    if (!sameOwner(current.ownerDescriptor, descriptor)) {
      throw new SurfacePortError("surface_owner_mismatch");
    }
    if (!current.ownerDescriptor.isLive()) {
      clearCurrent();
      throw new SurfacePortError("surface_port_unavailable");
    }
    return current;
  };

  const ensureSuspension = (state: LifecycleState, suspension: unknown): SurfaceSuspension => {
    if (
      !suspension ||
      typeof suspension !== "object" ||
      !issuedSuspensions.has(suspension) ||
      suspension !== state.suspension
    ) {
      throw new SurfacePortError("surface_port_stale");
    }
    return suspension as SurfaceSuspension;
  };

  const ensureBinding = (state: LifecycleState, binding: unknown): SurfacePortBinding => {
    if (!binding || typeof binding !== "object" || !issuedBindings.has(binding) || binding !== state.binding) {
      throw new SurfacePortError("project_binding_stale");
    }
    return binding as SurfacePortBinding;
  };

  const registry: CanvasReadSurfaceRegistry = Object.freeze({
    openProjectSession(owner, binding) {
      const state = requireCurrentOwner(owner);
      if (state.status !== "committed" || !state.selection) throw new SurfacePortError("surface_port_suspended");
      if (!sameVerifiedTarget(state.selection, { binding, canonicalRootDigest: state.selection.canonicalRootDigest })) {
        throw new SurfacePortError("project_binding_stale");
      }
      if (activeSession) {
        registry.assertProjectSessionOwner(activeSession.handle, owner);
        return activeSession.handle;
      }
      const handle = Object.freeze({}) as ProjectSurfaceSession;
      const controller = new AbortController();
      const session: ProjectSessionState = {
        handle, owner, descriptor: state.ownerDescriptor, controller,
        identity: Object.freeze({ sessionId: requiredString(randomId()), binding: state.binding!.binding,
          canonicalRootDigest: state.selection.canonicalRootDigest, signal: controller.signal }),
      };
      sessions.set(handle, session);
      activeSession = session;
      return handle;
    },
    resolveProjectSession(session) {
      const stored = session && typeof session === "object" ? sessions.get(session) : undefined;
      if (!stored || stored !== activeSession || stored.controller.signal.aborted) throw new SurfacePortError("project_binding_stale");
      const state = requireCurrentOwner(stored.owner);
      if (state.status !== "committed" || !state.selection) throw new SurfacePortError("surface_port_suspended");
      if (!sameVerifiedTarget(state.selection, stored.identity)) {
        registry.revokeProjectSession(session);
        throw new SurfacePortError("project_binding_stale");
      }
      return stored.identity;
    },
    assertProjectSessionOwner(session, owner) {
      registry.resolveProjectSession(session);
      const stored = sessions.get(session)!;
      if (!sameOwner(stored.descriptor, ownerDescriptor(owner))) throw new SurfacePortError("surface_owner_mismatch");
    },
    async verifyProjectSession(session) {
      const expected = registry.resolveProjectSession(session);
      let fresh: WorkspaceProjectIdentity;
      try { fresh = await input.resolveProjectIdentity(expected.binding.projectId); }
      catch {
        // IO failure retires this authority, not the authenticated frame's
        // registration. Fresh user intent can revalidate disk identity and open
        // a new session; no old action or approval becomes valid again.
        registry.revokeProjectSession(session);
        throw new SurfacePortError("project_identity_unavailable");
      }
      registry.resolveProjectSession(session);
      if (!sameProjectSelection({ ...expected.binding, canonicalRootDigest: expected.canonicalRootDigest }, fresh)) {
        clearCurrent();
        throw new SurfacePortError("project_binding_stale");
      }
      return expected;
    },
    captureProjectSessionPort(session) {
      const identity = registry.resolveProjectSession(session);
      const captured = registry.captureCanvasReadPort(sessions.get(session)!.owner, current!.binding);
      captures.set(captured, Object.freeze({ ...captures.get(captured)!, sessionSignal: identity.signal }));
      return captured;
    },
    revokeProjectSession(session) {
      const stored = sessions.get(session);
      if (!stored) throw new SurfacePortError("project_binding_stale");
      if (activeSession === stored) activeSession = null;
      stored.controller.abort();
    },
    suspend(owner, request) {
      const descriptor = ownerDescriptor(owner);
      if (current && !sameOwner(current.ownerDescriptor, descriptor)) {
        if (current.ownerDescriptor.isLive()) throw new SurfacePortError("surface_owner_mismatch");
        clearCurrent();
      }
      if (lastReleased && !sameOwner(lastReleased.ownerDescriptor, descriptor)) {
        if (lastReleased.ownerDescriptor.isLive()) throw new SurfacePortError("surface_owner_mismatch");
      }
      // A new lifecycle retires the explicit-release retry tombstone. From
      // this point an old ACK retry is stale and can never clear the new port.
      lastReleased = null;
      const surfaceInstanceId = requiredString(request.surfaceInstanceId);
      const suspension = Object.freeze({
        version: SURFACE_PORT_BINDING_VERSION,
        suspensionId: requiredString(randomId()),
        surfaceInstanceId,
        portRevision: ++portRevision,
        nonce: requiredString(randomId()),
      }) as SurfaceSuspension;
      issuedSuspensions.add(suspension);
      current = {
        epoch: ++epoch,
        owner,
        ownerDescriptor: descriptor,
        surfaceInstanceId,
        suspension,
        status: "suspended",
        opening: null,
        binding: null,
        selection: null,
      };
      announceLifecycleChange();
      publishSelection(null);
      return suspension;
    },

    async readForOpening(owner, request, read) {
      // 登记与 read() 的第一步在同一拍里：外部写要么已经排在这次读的前面，要么看得见「正在打开」。
      const state = requireCurrentOwner(owner);
      ensureSuspension(state, request.suspension);
      if (state.status !== "suspended") throw new SurfacePortError("surface_port_stale");
      const opening = Object.freeze({ projectId: requiredString(request.projectId) });
      // 已经交给窗口的同号记录不能被另一个目录顶替。读取失败后仍可在同一轮恢复重开。
      const repeated = state.opening?.resolve && state.opening.projectId === opening.projectId;
      state.opening = opening;
      announceLifecycleChange();
      const abandon = (): void => {
        if (current !== state || state.opening !== opening) return;
        state.opening = null;
        announceLifecycleChange();
      };
      let opened: Awaited<ReturnType<typeof read>>;
      try {
        opened = await read();
        if (current !== state || state.opening !== opening || state.status !== "suspended") throw new SurfacePortError("surface_port_stale");
        if (opened === null) abandon();
        else {
          if (repeated) throw new SurfacePortError("surface_port_stale");
          // 只留下主进程由实际读件生成的解析器，不把正文或路径带到窗口的提交请求里。
          const { projectId } = opening;
          const resolve = input.prepareOpenedIdentity?.(projectId, opened) ?? (() => input.resolveProjectIdentity(projectId));
          state.opening = Object.freeze({ projectId, resolve });
        }
      } catch (error) {
        abandon();
        throw error;
      }
      return opened;
    },

    projectPresence(projectId) {
      if (!current) return "closed";
      if (!current.ownerDescriptor.isLive()) {
        clearCurrent();
        return "closed";
      }
      if (current.status === "committed") return current.selection?.projectId === projectId ? "open" : "closed";
      return current.opening?.projectId === projectId ? "opening" : "closed";
    },

    lifecycleVersion: () => lifecycleVersion,

    waitForLifecycleChange(since, signal) {
      if (lifecycleVersion !== since || signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        const wake = (): void => {
          lifecycleWaiters.delete(wake);
          signal.removeEventListener("abort", wake);
          resolve();
        };
        lifecycleWaiters.add(wake);
        signal.addEventListener("abort", wake, { once: true });
      });
    },

    async commitCanvasRead(owner, request) {
      const state = requireCurrentOwner(owner);
      const suspension = ensureSuspension(state, request.suspension);
      if (state.status !== "suspended") throw new SurfacePortError("surface_port_stale");
      const projectId = requiredString(request.projectId);
      const opening = state.opening;
      if (projectId !== opening?.projectId || !opening.resolve) throw new SurfacePortError("surface_port_stale");
      const expectedEpoch = state.epoch;
      // 一份读取证据只能签一次。签发失败后保留「正在打开」，允许同一轮重新读盘再交。
      state.opening = Object.freeze({ projectId });
      state.status = "committing";
      let resolved: WorkspaceProjectIdentity;
      try {
        resolved = await opening.resolve();
      } catch {
        if (current === state && state.epoch === expectedEpoch) state.status = "suspended";
        throw new SurfacePortError("project_identity_unavailable");
      }
      if (current !== state || state.epoch !== expectedEpoch || state.suspension !== suspension) {
        throw new SurfacePortError("surface_port_stale");
      }
      if (!state.ownerDescriptor.isLive()) {
        clearCurrent();
        throw new SurfacePortError("surface_port_unavailable");
      }
      if (resolved.projectId !== projectId) {
        state.status = "suspended";
        throw new SurfacePortError("project_identity_unavailable");
      }
      let project: ProjectBinding;
      let selection: CommittedSurfaceProjectSelection;
      try {
        project = freezeProjectBinding(resolved);
        selection = freezeSelection(resolved);
      } catch {
        state.status = "suspended";
        throw new SurfacePortError("project_identity_unavailable");
      }
      let binding: SurfacePortBinding;
      try {
        binding = Object.freeze({
          version: SURFACE_PORT_BINDING_VERSION,
          bindingId: requiredString(randomId()),
          binding: project,
          webContentsId: state.ownerDescriptor.webContentsId,
          processId: state.ownerDescriptor.processId,
          frameRoutingId: state.ownerDescriptor.frameRoutingId,
          origin: state.ownerDescriptor.origin,
          surfaceInstanceId: state.surfaceInstanceId,
          portRevision: state.suspension.portRevision,
          nonce: requiredString(randomId()),
        }) as SurfacePortBinding;
      } catch (error) {
        state.status = "suspended";
        throw error;
      }
      issuedBindings.add(binding);
      state.binding = binding;
      state.selection = selection;
      state.status = "committed";
      announceLifecycleChange();
      if (activeSession && (!sameOwner(activeSession.descriptor, state.ownerDescriptor)
        || !sameVerifiedTarget(selection, activeSession.identity))) registry.revokeProjectSession(activeSession.handle);
      publishSelection(state.selection);
      return binding;
    },

    release(owner, request) {
      if (!current) {
        const descriptor = ownerDescriptor(owner);
        if (!lastReleased) throw new SurfacePortError("surface_port_unavailable");
        if (!sameOwner(lastReleased.ownerDescriptor, descriptor)) {
          throw new SurfacePortError("surface_owner_mismatch");
        }
        if (request.authority !== lastReleased.authority) {
          throw new SurfacePortError("surface_port_stale");
        }
        return;
      }
      const state = requireCurrentOwner(owner);
      const authority = request.authority;
      const matchesSuspension = authority === state.suspension && issuedSuspensions.has(authority);
      const matchesBinding = authority === state.binding && Boolean(authority && issuedBindings.has(authority));
      if (!matchesSuspension && !matchesBinding) throw new SurfacePortError("surface_port_stale");
      lastReleased = Object.freeze({
        owner,
        ownerDescriptor: state.ownerDescriptor,
        authority,
      });
      clearCurrent();
    },

    invalidateOwner(owner) {
      const descriptor = input.ownerAuthority.resolve(owner);
      if (activeSession && sameOwner(activeSession.descriptor, descriptor)) registry.revokeProjectSession(activeSession.handle);
      if (current && sameOwner(current.ownerDescriptor, descriptor)) clearCurrent();
      if (lastReleased && sameOwner(lastReleased.ownerDescriptor, descriptor)) lastReleased = null;
    },

    resolveSuspensionWire(owner, suspension) {
      const state = requireCurrentOwner(owner);
      if (!sameSuspensionWire(suspension, state.suspension)) {
        throw new SurfacePortError("surface_port_stale");
      }
      return state.suspension;
    },

    resolveBindingWire(owner, binding) {
      const state = requireCurrentOwner(owner);
      if (state.status !== "committed" || !state.binding || !sameBindingWire(binding, state.binding)) {
        throw new SurfacePortError("surface_port_stale");
      }
      return state.binding;
    },

    resolveReleaseWire(owner, authority) {
      if (current) {
        const state = requireCurrentOwner(owner);
        if (state.binding && sameBindingWire(authority, state.binding)) return state.binding;
        if (sameSuspensionWire(authority, state.suspension)) return state.suspension;
        throw new SurfacePortError("surface_port_stale");
      }
      const descriptor = ownerDescriptor(owner);
      if (!lastReleased) throw new SurfacePortError("surface_port_unavailable");
      if (!sameOwner(lastReleased.ownerDescriptor, descriptor)) {
        throw new SurfacePortError("surface_owner_mismatch");
      }
      const matches = issuedBindings.has(lastReleased.authority)
        ? sameBindingWire(authority, lastReleased.authority as SurfacePortBinding)
        : sameSuspensionWire(authority, lastReleased.authority as SurfaceSuspension);
      if (!matches) throw new SurfacePortError("surface_port_stale");
      return lastReleased.authority;
    },

    captureCanvasReadPort(owner, binding) {
      const state = requireCurrentOwner(owner);
      if (state.status === "suspended" || state.status === "committing") {
        throw new SurfacePortError("surface_port_suspended");
      }
      const verified = ensureBinding(state, binding);
      const captured = Object.freeze({}) as CapturedCanvasReadPort;
      captures.set(
        captured,
        Object.freeze({
          epoch: state.epoch,
          owner,
          binding: verified,
          sessionSignal: null,
        }),
      );
      return captured;
    },

    captureCommittedCanvasReadPort(target) {
      const state = current;
      if (!state || state.status !== "committed" || !state.binding || !state.selection) return null;
      if (state.selection.projectId !== target.binding.projectId) return null;
      if (!sameVerifiedTarget(state.selection, target)) {
        throw new SurfacePortError("project_binding_stale");
      }
      return registry.captureCanvasReadPort(state.owner, state.binding);
    },

    resolveCapturedCanvasReadPort(captured) {
      if (!captured || typeof captured !== "object") throw new SurfacePortError("surface_port_stale");
      const capture = captures.get(captured);
      if (!capture) throw new SurfacePortError("surface_port_stale");
      if (capture.sessionSignal?.aborted) throw new SurfacePortError("capability_cancelled");
      const state = current;
      if (
        !state ||
        state.status !== "committed" ||
        state.epoch !== capture.epoch ||
        state.owner !== capture.owner ||
        state.binding !== capture.binding ||
        !issuedBindings.has(capture.binding)
      ) {
        throw new SurfacePortError("surface_port_stale");
      }
      const descriptor = ownerDescriptor(capture.owner);
      if (!sameOwner(descriptor, state.ownerDescriptor)) {
        throw new SurfacePortError("surface_owner_mismatch");
      }
      return Object.freeze({ owner: descriptor, binding: capture.binding, sessionSignal: capture.sessionSignal });
    },

    async assertCanvasReadPortReply(captured, replyBinding) {
      if (!captured || typeof captured !== "object") throw new SurfacePortError("surface_port_stale");
      const capture = captures.get(captured);
      if (!capture) throw new SurfacePortError("surface_port_stale");
      if (capture.sessionSignal?.aborted) throw new SurfacePortError("capability_cancelled");
      const state = current;
      if (
        !state ||
        state.status !== "committed" ||
        state.epoch !== capture.epoch ||
        state.owner !== capture.owner ||
        state.binding !== capture.binding ||
        !sameBindingWire(replyBinding, capture.binding) ||
        !issuedBindings.has(capture.binding)
      ) {
        throw new SurfacePortError("surface_port_stale");
      }
      let fresh: WorkspaceProjectIdentity;
      try {
        fresh = await input.resolveProjectIdentity(capture.binding.binding.projectId);
      } catch {
        if (activeSession?.controller.signal === capture.sessionSignal) {
          registry.revokeProjectSession(activeSession.handle);
        }
        throw new SurfacePortError("project_identity_unavailable");
      }
      if (capture.sessionSignal?.aborted) throw new SurfacePortError("capability_cancelled");
      if (current !== state || state.epoch !== capture.epoch || state.binding !== capture.binding) {
        throw new SurfacePortError("surface_port_stale");
      }
      if (!state.ownerDescriptor.isLive()) {
        clearCurrent();
        throw new SurfacePortError("surface_port_unavailable");
      }
      if (!state.selection || !sameProjectSelection(state.selection, fresh)) {
        clearCurrent();
        throw new SurfacePortError("project_binding_stale");
      }
      return capture.binding;
    },

    getCommittedProjectSelection() {
      if (!current || current.status !== "committed" || !current.selection) return null;
      if (!current.ownerDescriptor.isLive()) {
        clearCurrent();
        return null;
      }
      return current.selection;
    },
  });
  issuedCanvasReadSurfaceRegistries.add(registry);
  return registry;
}
