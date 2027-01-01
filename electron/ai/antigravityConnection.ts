import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import { ANTIGRAVITY_IMAGE_MODEL_KEY, hasAntigravityExecutionProof, parseAntigravityTestRequest, type AntigravityCapability, type AntigravityCheck, type AntigravityTestRequest, type AntigravityConnectionStatus } from "../shared/antigravity";
import type { Model } from "../catalog/types";
import {
  assertPreparedAntigravityInvocation,
  assertAntigravityPlatform,
  buildAntigravityEnv,
  prepareAntigravityInvocation,
  resolveAntigravityBin,
  runAntigravityProcess,
  type AntigravityInvocation,
  type PreparedAntigravityInvocation,
} from "./antigravityProcess";
import type { AntigravityResult } from "./antigravityProtocol";
import { verifyAntigravityCapability } from "./antigravityVerification";

const exec = promisify(execFile);
export type AntigravityDiscovery = { version: string; models: AntigravityConnectionStatus["models"] };
export type AntigravityConnectionEvidence = Pick<AntigravityConnectionStatus, "checkedAt" | "version" | "models" | "code">
  & { state: "reachable" | "unavailable"; checks: AntigravityCheck[] };

export function isAntigravitySessionLost(code?: string): boolean {
  return Boolean(code && /NOT_INSTALLED|LOGIN_REQUIRED|WINDOWS_UNSUPPORTED/.test(code));
}
export type PreparedAntigravity = PreparedAntigravityInvocation & { discovery: AntigravityDiscovery };
type Dependencies = {
  probe: (signal?: AbortSignal) => Promise<AntigravityDiscovery>;
  prepare?: (signal?: AbortSignal) => Promise<PreparedAntigravity>;
  run: (signal: AbortSignal, request: AntigravityTestRequest, version: string,
    prepared?: PreparedAntigravity) => Promise<AntigravityResult>;
  bin: () => string;
};

/** CLI 1.1.21 `agy models` emits ID<TAB>label, not JSON or capability metadata. */
export function parseAntigravityModels(stdout: string): AntigravityConnectionStatus["models"] {
  const seen = new Set<string>();
  return stdout.trim().split(/\r?\n/).map((line) => {
    const fields = line.split("\t");
    const [id, label] = fields;
    if (fields.length !== 2 || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(id)
      || !label?.trim() || label.length > 256 || /\p{C}/u.test(label) || seen.has(id)) {
      throw new Error("ANTIGRAVITY_MODELS_INVALID");
    }
    seen.add(id);
    return { id, label: label.trim() };
  });
}

async function antigravityEnvironment(): Promise<NodeJS.ProcessEnv> {
  const [{ getProxyStatus }, { readProxyPrefs }] = await Promise.all([import("../systemProxy.js"), import("../proxySettings.js")]);
  const status = getProxyStatus(readProxyPrefs());
  const env = buildAntigravityEnv();
  // Apply Nomi's resolved preference, never silently inherit a different proxy.
  // CLI support for every Google endpoint is still subject to upstream behavior.
  if (status.activeUrl) {
    env.HTTPS_PROXY = status.activeUrl; env.HTTP_PROXY = status.activeUrl;
    env.NO_PROXY = "localhost,127.0.0.1,::1";
  }
  return env;
}

/** Invocation/env overrides are main-process test seams, never renderer input. */
export async function prepareAntigravity(signal?: AbortSignal, overrides: {
  invocation?: AntigravityInvocation; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform;
} = {}): Promise<PreparedAntigravity> {
  assertAntigravityPlatform(overrides.platform);
  const env = overrides.env ?? await antigravityEnvironment();
  const prepared = await prepareAntigravityInvocation({ invocation: overrides.invocation, env });
  const bin = prepared.invocation.command;
  const prefix = prepared.invocation.args;
  const options = { cwd: os.tmpdir(), env: prepared.env, timeout: 15_000,
    maxBuffer: 131_072, windowsHide: true, signal };
  try {
    const versionRun = exec(bin, [...prefix, "--version"], options);
    versionRun.child.stdin?.on("error", () => {}); // exec reports the authoritative process error/exit.
    versionRun.child.stdin?.end();
    const versionResult = await versionRun;
    await assertPreparedAntigravityInvocation(prepared);
    const version = versionResult.stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0];
    if (!version) throw new Error("ANTIGRAVITY_VERSION_UNRECOGNIZED");
    const modelRun = exec(bin, [...prefix, "models"], options);
    // Noninteractive discovery waits for EOF with Node's otherwise-open pipe.
    modelRun.child.stdin?.on("error", () => {});
    modelRun.child.stdin?.end();
    const modelResult = await modelRun;
    await assertPreparedAntigravityInvocation(prepared);
    return { ...prepared, discovery: { version, models: parseAntigravityModels(modelResult.stdout) } };
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string };
    if (failure.code === "ENOENT") throw Object.assign(new Error("ANTIGRAVITY_NOT_INSTALLED"), { cause: error });
    if (/please sign in|authentication required|not authenticated|login required/i.test(failure.stderr || "")) {
      throw Object.assign(new Error("ANTIGRAVITY_LOGIN_REQUIRED"), { cause: error });
    }
    if (failure.message.startsWith("ANTIGRAVITY_")) throw failure;
    throw Object.assign(new Error("ANTIGRAVITY_PROBE_FAILED"), { cause: error });
  }
}

/** Read-only discovery keeps its legacy return shape; execution callers use prepareAntigravity. */
export async function probeAntigravity(signal?: AbortSignal, overrides: {
  invocation?: AntigravityInvocation; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform;
} = {}): Promise<AntigravityDiscovery> {
  return (await prepareAntigravity(signal, overrides)).discovery;
}

export class AntigravityConnection {
  private active?: AbortController;
  private revision = 0;
  private generation = 0;
  private version?: string;
  private checks: AntigravityCheck[] = [];
  private models: AntigravityConnectionStatus["models"] = [];
  private observation?: Pick<AntigravityConnectionEvidence, "checkedAt" | "code">;
  constructor(private readonly deps: Dependencies) {}

  /** Main-only persistent evidence; never accept records through renderer IPC. */
  restore(values: unknown): void {
    if (this.revision || !Array.isArray(values)) return;
    for (const raw of values) {
      try {
        if (!raw || typeof raw !== "object") continue;
        const { capability, modelId, state, version, checkedAt, code } = raw;
        const request = parseAntigravityTestRequest({ capability, modelId });
        if (!["passed", "failed"].includes(state) || typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)
          || !Number.isSafeInteger(checkedAt) || checkedAt < 0 || checkedAt > Date.now()) continue;
        this.replaceCheck(request, { ...request, state, version, checkedAt,
          ...(typeof code === "string" && /^ANTIGRAVITY_[A-Z_]+$/.test(code) ? { code } : {}) });
      } catch { /* Invalid cached records never grant readiness. */ }
    }
  }

  private state(state: AntigravityConnectionStatus["state"], code?: string): AntigravityConnectionStatus {
    const bin = this.deps.bin();
    const quoted = "'" + bin.replace(/'/g, "'\\''") + "'";
    return { state, ...(code ? { code } : {}), ...(this.version ? { version: this.version } : {}), checkedAt: Date.now(),
      loginCommand: process.platform === "win32" ? '& "' + bin.replace(/"/g, '""') + '"' : quoted,
      models: this.models.map((model) => ({ ...model })), checks: this.models.length ? this.checks.map((check) => ({ ...check })) : [] };
  }
  private error(error: unknown): AntigravityConnectionStatus {
    const code = error instanceof Error && /^ANTIGRAVITY_[A-Z_]+$/.test(error.message) ? error.message : "ANTIGRAVITY_TEST_FAILED";
    const state = code.includes("NOT_INSTALLED") ? "missing" : code.includes("LOGIN_REQUIRED") ? "login-required"
      : /PROFILE_UNVERIFIED|INVALID_INIT|INIT_TIMEOUT|TOOLS_UNSUPPORTED|PLATFORM_UNVERIFIED|QUOTA/.test(code) ? "limited" : "error";
    return this.state(state, code);
  }
  private discovered(discovery: AntigravityDiscovery): void {
    if (!discovery.models.length) throw new Error("ANTIGRAVITY_MODELS_INVALID");
    const nextIds = new Set(discovery.models.map((model) => model.id));
    if ((this.version && this.version !== discovery.version) || this.models.some((model) => !nextIds.has(model.id))) {
      this.generation += 1;
    }
    if (this.version && this.version !== discovery.version) this.checks = [];
    this.checks = this.checks.filter((check) => check.version === discovery.version);
    this.version = discovery.version;
    this.models = discovery.models;
    this.checks = this.checks.filter((check) => check.modelId === "auto" || this.models.some((model) => model.id === check.modelId));
    this.observation = { checkedAt: Date.now() };
  }
  private discoveryFailed(error: unknown): AntigravityConnectionStatus {
    const hadModels = this.models.length > 0;
    this.models = [];
    const status = this.error(error);
    const sessionLost = isAntigravitySessionLost(status.code);
    if (hadModels || (sessionLost && this.checks.length > 0)) this.generation += 1;
    this.observation = { checkedAt: status.checkedAt, code: status.code };
    if (sessionLost) this.checks = [];
    return status;
  }
  connectionGeneration(): number {
    return this.generation;
  }
  readEvidence(): AntigravityConnectionEvidence | undefined {
    if (!this.observation) return undefined;
    return { ...this.observation, state: this.models.length ? "reachable" : "unavailable", version: this.version,
      models: this.models.map((model) => ({ ...model })), checks: this.models.length ? this.checks.map((check) => ({ ...check })) : [] };
  }
  canEnable(request?: AntigravityTestRequest): boolean {
    return this.models.length > 0 && this.checks.some((check) => check.state === "passed" && check.version === this.version
      && Date.now() - check.checkedAt < 600_000
      && (!request || (check.capability === request.capability && check.modelId === request.modelId)));
  }
  /** Version-bound historical evidence. Unlike enable toggles, runtime/write authorization is not freshness-bound. */
  hasPassed(request: AntigravityTestRequest, version = this.version): boolean {
    return Boolean(version) && this.checks.some((check) => check.state === "passed" && check.version === version
      && check.capability === request.capability && check.modelId === request.modelId);
  }
  modelReady(modelKey: string, capability?: AntigravityCapability): boolean | undefined {
    if (!this.observation) return undefined;
    if (!this.models.length) return false;
    if (modelKey === ANTIGRAVITY_IMAGE_MODEL_KEY) {
      const tested = capability ? [capability] : ["image", "edit"] as const;
      return tested.some((kind) => (kind === "image" || kind === "edit") && this.hasPassed({ modelId: "auto", capability: kind }));
    }
    if (modelKey !== "auto" && !this.models.some((model) => model.id === modelKey)) return false;
    if (capability && capability !== "text" && capability !== "vision") return false;
    return hasAntigravityExecutionProof({ modelId: modelKey, capability: capability ?? "text" }, (request) => this.hasPassed(request));
  }
  private replaceCheck(request: AntigravityTestRequest, check?: AntigravityCheck): void {
    this.checks = this.checks.filter((item) => item.capability !== request.capability || item.modelId !== request.modelId);
    if (check) this.checks.push(check);
  }

  async status(publish?: (status: AntigravityConnectionStatus, isCurrent: () => boolean) => Promise<unknown>): Promise<AntigravityConnectionStatus> {
    if (this.active) return this.state("unverified", "ANTIGRAVITY_TEST_ACTIVE");
    const revision = ++this.revision;
    const isCurrent = () => revision === this.revision;
    const superseded = () => ({ ...this.state("unverified"), checks: [] });
    let status: AntigravityConnectionStatus;
    try {
      const discovery = await this.deps.probe();
      if (!isCurrent()) return superseded();
      this.discovered(discovery);
      status = this.state(this.canEnable() ? "ready" : "unverified");
    } catch (error) {
      if (!isCurrent()) return superseded();
      status = this.discoveryFailed(error);
    }
    if (publish) {
      await publish(status, isCurrent);
      if (!isCurrent()) return superseded();
    }
    return status;
  }

  async test(value?: AntigravityTestRequest): Promise<AntigravityConnectionStatus> {
    const request = parseAntigravityTestRequest(value);
    if (this.active) return this.state("unverified", "ANTIGRAVITY_TEST_ACTIVE");
    const controller = new AbortController(); this.active = controller;
    const revision = ++this.revision;
    this.replaceCheck(request);
    let discovered = false;
    try {
      const prepared = this.deps.prepare ? await this.deps.prepare(controller.signal) : undefined;
      const discovery = prepared?.discovery ?? await this.deps.probe(controller.signal);
      if (controller.signal.aborted || revision !== this.revision) return this.state("unverified", "ANTIGRAVITY_CANCELLED");
      this.discovered(discovery); discovered = true;
      if (request.modelId !== "auto" && !this.models.some((model) => model.id === request.modelId)) {
        throw new Error("ANTIGRAVITY_MODEL_NOT_DISCOVERED");
      }
      const result = prepared
        ? await this.deps.run(controller.signal, request, discovery.version, prepared)
        : await this.deps.run(controller.signal, request, discovery.version);
      if (controller.signal.aborted || revision !== this.revision) return this.state("unverified", "ANTIGRAVITY_CANCELLED");
      if (request.capability === "text" && result.text.trim() !== "OK") throw new Error("ANTIGRAVITY_TEST_ASSERTION_FAILED");
      this.replaceCheck(request, { ...request, state: "passed", version: discovery.version, checkedAt: Date.now() });
      return this.state("ready");
    } catch (error) {
      if (controller.signal.aborted || revision !== this.revision) return this.state("unverified", "ANTIGRAVITY_CANCELLED");
      const status = this.error(error);
      if (!discovered || isAntigravitySessionLost(status.code)) return this.discoveryFailed(error);
      this.replaceCheck(request, { ...request, state: "failed", version: this.version!, checkedAt: Date.now(), code: status.code });
      return this.error(error);
    } finally {
      if (this.active === controller) this.active = undefined;
    }
  }

  cancel(): void { this.revision++; this.active?.abort(); }
}

export const antigravityConnection = new AntigravityConnection({
  probe: probeAntigravity, prepare: prepareAntigravity, bin: resolveAntigravityBin,
  run: (signal, request, version, prepared) => verifyAntigravityCapability(request, version, signal,
    async (input) => {
      if (!prepared) throw new Error("ANTIGRAVITY_EXECUTABLE_UNPREPARED");
      return runAntigravityProcess(input, { preparedInvocation: prepared });
    }),
});

export function readAntigravityConnectionEvidence(): AntigravityConnectionEvidence | undefined {
  return process.platform === "win32"
    ? { state: "unavailable", code: "ANTIGRAVITY_WINDOWS_UNSUPPORTED", checkedAt: 0, models: [], checks: [] }
    : antigravityConnection.readEvidence();
}

export function antigravityConnectionGeneration(): number {
  return antigravityConnection.connectionGeneration();
}

export function antigravityConnectionReady(model: Pick<Model, "modelKey">, capability?: AntigravityCapability): boolean | undefined {
  return process.platform === "win32" ? false : antigravityConnection.modelReady(model.modelKey, capability);
}
