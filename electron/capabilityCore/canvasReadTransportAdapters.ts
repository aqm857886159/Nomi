import { safeTransportFailure } from "./transportFailure";
import { CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODE_SET } from "../shared/surfacePortBinding";
import { CANVAS_READ_CAPABILITY, type CanvasReadResult } from "../shared/agentCapabilities/canvasRead";
import type { RuntimeToolCall, RuntimeToolDecision } from "../shared/agentCapabilities/transportContracts";
import type { CapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import {
  type CanvasReadSurfaceRegistry,
  type ProjectSurfaceSession,
} from "./canvasReadSurfaceRegistry";
import type { VerifiedProjectSessionBinding } from "./projectSessionRuntime";
import {
  createMcpCanvasReadVerifiedInvocationFactory,
  createRendererCanvasReadVerifiedInvocationFactory,
  type InternalCanvasReadVerifiedInvocationFactory,
} from "./verifiedCapabilityInvocation";

type ExecuteOptions = Readonly<{ signal?: AbortSignal }>;
const NOT_HANDLED = Object.freeze({ handled: false as const });

export function isCanvasReadTransportMethod(method: string): boolean {
  if (method !== CANVAS_READ_CAPABILITY.id) return false;
  return true;
}

function safeFailure(error: unknown): Extract<RuntimeToolDecision, { ok: false }> {
  return safeTransportFailure(error, { allowedCodes: CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODE_SET, fallbackCode: "capability_execution_failed" });
}

export function createMcpCanvasReadTransportAdapter(
  input: Readonly<{
    projectSession: VerifiedProjectSessionBinding;
    executor: Pick<CapabilityExecutorRegistry, "execute">;
  }>,
) {
  const factory = createMcpCanvasReadVerifiedInvocationFactory({ projectSession: input.projectSession });
  const execute = async (requestBody: unknown, options: ExecuteOptions = {}) => {
    const invocation = await factory.mint({ requestBody });
    return input.executor.execute(invocation, options);
  };
  return Object.freeze({
    execute,
    async tryExecute(method: string, requestBody: unknown, options: ExecuteOptions = {}) {
      if (!isCanvasReadTransportMethod(method)) return NOT_HANDLED;
      return Object.freeze({ handled: true as const, result: await execute(requestBody, options) });
    },
  });
}

export function createInternalCanvasReadTransportAdapter(
  input: Readonly<{
    factory: InternalCanvasReadVerifiedInvocationFactory;
    executor: Pick<CapabilityExecutorRegistry, "execute">;
  }>,
) {
  const execute = async (request: Readonly<{ bearer: string; requestBody: unknown }>, options: ExecuteOptions = {}) => {
    const invocation = await input.factory.mint(request);
    return input.executor.execute(invocation, options);
  };
  return Object.freeze({
    execute,
    async tryExecute(
      method: string,
      request: Readonly<{ bearer: string; requestBody: unknown }>,
      options: ExecuteOptions = {},
    ) {
      if (!isCanvasReadTransportMethod(method)) return NOT_HANDLED;
      return Object.freeze({ handled: true as const, result: await execute(request, options) });
    },
  });
}

type PiCanvasReadDecision = Extract<RuntimeToolDecision, { ok: false }>
  | { ok: true; result: CanvasReadResult; silent: true };

type PiCanvasReadTransportAdapter = Readonly<{
  tryExecute(call: RuntimeToolCall, signal: AbortSignal): Promise<PiCanvasReadDecision | null>;
  dispose(): void;
}>;

export function createPiCanvasReadTransportAdapter(
  input: Readonly<{
    registry: CanvasReadSurfaceRegistry;
    session: ProjectSurfaceSession;
    requestId: string;
    executor: Pick<CapabilityExecutorRegistry, "execute">;
  }>,
): PiCanvasReadTransportAdapter {
  const factory = createRendererCanvasReadVerifiedInvocationFactory({
    registry: input.registry,
    session: input.session,
    requestId: input.requestId,
  });
  return Object.freeze({
    async tryExecute(call, signal) {
      if (call.toolName !== CANVAS_READ_CAPABILITY.aliases.pi) return null;
      try {
        const invocation = await factory.mint({ toolCallId: call.toolCallId, input: call.args });
        const result = await input.executor.execute(invocation, { signal });
        return { ok: true, result, silent: true };
      } catch (error) {
        return safeFailure(error);
      }
    },
    dispose() {},
  });
}
