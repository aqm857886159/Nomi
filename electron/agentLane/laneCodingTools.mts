import { isLaneCommand, laneExecutionFields, type LaneToolEffect } from '../shared/agentLane/laneToolContract.js';
// Agent lane · **把 pi 自带的 coding 工具原样接进来**，一个执行器都不自研（`pi-coding-agent@1.7.0`）。
//
// 1.7.0 起 `pi-agent-core` 的 `AgentTool.execute(id, params, signal, onUpdate)` 与 `pi-coding-agent`
// 工具定义完全同形，0.85.1 时期 6 参数 `AgentHarnessTool` 签名转接胶水已同提交删除；
// 同时在 Windows（`platform === 'win32'`）原生接通 `createPowerShellToolDefinition`（`report.md:52`），
// 与 `bash` 共用同一份 `laneBashSpawnHook`（摘密钥环境变量 + 锁项目根 `cwd`）、超时上限与审批闸策略。
import { LANE_CODING_TOOL_NAMES, LANE_WINDOWS_CODING_TOOL_NAMES } from '../shared/agentLane/laneToolGroupNames.js';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import type { LaneExecutableTool } from './laneTools.mjs';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import { MODEL_IMAGE_LIMITS } from './laneModelImages.mjs';
import { createLaneCodingPaths, LaneCodingPathError, type LaneTrustedSkillLocations, type LaneTrustedSkillRoots } from './laneCodingPaths.mjs';
import {
  formatSkillLogicalLocation,
  isSkillLogicalLocation,
  parseSkillLogicalLocation,
  redactSkillHostPath,
  redactSkillHostPathText,
  redactSkillLocationsInText,
  rewriteSkillLocationsInShellCommand,
  type SkillShellDialect,
} from '../shared/skillKey.js';
import { walkShellHome, type LaneBashOperations, type LaneSandbox } from './laneCodingSandbox.mjs';

export { LANE_CODING_TOOL_NAMES, LANE_WINDOWS_CODING_TOOL_NAMES };
/** @internal 只给测试用 */
export type LaneCodingToolName = (typeof LANE_CODING_TOOL_NAMES)[number];
export type AnyLaneCodingToolName = (typeof LANE_WINDOWS_CODING_TOOL_NAMES)[number];

export function laneCodingToolNames(platform: NodeJS.Platform = process.platform): readonly AnyLaneCodingToolName[] {
  return platform === 'win32' ? LANE_WINDOWS_CODING_TOOL_NAMES : LANE_CODING_TOOL_NAMES;
}

export const LANE_CODING_TOOL_EFFECTS: Readonly<Record<AnyLaneCodingToolName, LaneToolEffect>> = {
  read: 'read', grep: 'read', find: 'read', ls: 'read',
  edit: 'reversible_local', write: 'reversible_local', bash: 'reversible_local', powershell: 'reversible_local',
};

const SECRET_ENV_NAME = /(^|_)(KEY|TOKEN|SECRET|CREDENTIALS?|PASSWORD|PASSWD|AUTH|APIKEY|SESSION)($|_)|API_?KEY/i;

export function sanitizeSpawnEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (SECRET_ENV_NAME.test(name)) continue;
    clean[name] = value;
  }
  return clean;
}

export interface LaneBashSpawnContext { command: string; cwd: string; env: NodeJS.ProcessEnv }

export function laneBashSpawnHook(projectDir: string) {
  return (context: LaneBashSpawnContext): LaneBashSpawnContext => {
    const home = walkShellHome(context.env);
    return {
      command: context.command, cwd: path.resolve(projectDir),
      env: { ...sanitizeSpawnEnvironment(context.env), ...(home ? { HOME: home, USERPROFILE: home } : {}) },
    };
  };
}

export interface PiCodingToolFactories {
  createReadTool(cwd: string, options?: unknown): PiAgentTool;
  createGrepTool(cwd: string, options?: unknown): PiAgentTool;
  createFindTool(cwd: string, options?: unknown): PiAgentTool;
  createLsTool(cwd: string, options?: unknown): PiAgentTool;
  createEditTool(cwd: string, options?: unknown): PiAgentTool;
  createWriteTool(cwd: string, options?: unknown): PiAgentTool;
  createBashTool(cwd: string, options?: unknown): PiAgentTool;
  createPowerShellTool?(cwd: string, options?: unknown): PiAgentTool;
}

export interface PiAgentTool {
  name: string;
  label: string;
  description: string;
  parameters: object;
  prepareArguments?(args: unknown): unknown;
  executionMode?: 'sequential' | 'parallel';
  replay?: 'never' | 'safe';
  execute(toolCallId: string, params: unknown, signal?: AbortSignal, onUpdate?: (partial: AgentToolResult<unknown>) => void, context?: unknown): Promise<AgentToolResult<unknown>>;
}

export async function loadPiCodingToolFactories(): Promise<PiCodingToolFactories> {
  const pi = await import('@earendil-works/pi-coding-agent');
  return {
    createReadTool: pi.createReadToolDefinition,
    createGrepTool: pi.createGrepToolDefinition,
    createFindTool: pi.createFindToolDefinition,
    createLsTool: pi.createLsToolDefinition,
    createEditTool: pi.createEditToolDefinition,
    createWriteTool: pi.createWriteToolDefinition,
    createBashTool: pi.createBashToolDefinition,
    createPowerShellTool: pi.createPowerShellToolDefinition,
  } as unknown as PiCodingToolFactories;
}

export interface LaneCodingToolsInput {
  readonly projectDir: string;
  readonly trustedSkillRoots?: LaneTrustedSkillRoots;
  readonly trustedSkillLocations?: LaneTrustedSkillLocations;
  readonly canReadProject?: () => Promise<boolean>;
  /** 当前这个型号（pi 的读工具凭它说「这个型号看不了图」）。pi-agent-core 调工具不带它，要在这里递。 */
  readonly readingModel?: () => { id: string; input: ('text' | 'image')[] } | undefined;
  readonly sandbox: LaneSandbox;
  readonly powerShellOperations?: LaneBashOperations;
  readonly platform?: NodeJS.Platform;
  readonly bashTimeoutMs: number;
  readonly factories: PiCodingToolFactories;
  readonly fileSystem?: LaneCodingFileSystem;
}

interface LaneCodingFileSystem {
  readFile(absolutePath: string): Promise<Buffer>;
  writeFile(absolutePath: string, content: string): Promise<void>;
  access(absolutePath: string): Promise<void>;
  mkdir(dir: string): Promise<void>;
  stat(absolutePath: string): Promise<{ isDirectory(): boolean }>;
  readdir(absolutePath: string): Promise<string[]>;
  exists(absolutePath: string): Promise<boolean>;
}

async function defaultFileSystem(): Promise<LaneCodingFileSystem> {
  const fs = await import('node:fs/promises');
  return {
    readFile: (absolutePath) => fs.readFile(absolutePath),
    writeFile: (absolutePath, content) => fs.writeFile(absolutePath, content, 'utf8'),
    access: (absolutePath) => fs.access(absolutePath),
    mkdir: async (dir) => { await fs.mkdir(dir, { recursive: true }); },
    stat: (absolutePath) => fs.stat(absolutePath),
    readdir: (absolutePath) => fs.readdir(absolutePath),
    exists: async (absolutePath) => await fs.access(absolutePath).then(() => true, () => false),
  };
}

export async function createLaneCodingTools(
  input: LaneCodingToolsInput,
): Promise<LaneExecutableTool[]> {
  const fileSystem = input.fileSystem ?? (await defaultFileSystem());
  const paths = await createLaneCodingPaths(input.projectDir, input.trustedSkillRoots, input.trustedSkillLocations);
  const { projectDir } = paths;
  const { factories } = input;
  const platform = input.platform ?? process.platform;
  const readPath = async (target: string) => paths.read(target, input.canReadProject ? await input.canReadProject() : true);
  // 认图用 pi 自带的那一个（按文件头认）：读工具换了读盘那几样之后要把它接回去，不然图按文字读出来。
  // 它不是造工具的工厂，不放进 `factories`——那一组里的每一个都会被当成工具数。
  const { detectSupportedImageMimeTypeFromFile } = await import('@earendil-works/pi-coding-agent');

  const tools: PiAgentTool[] = [
    factories.createReadTool(projectDir, {
      operations: {
        readFile: async (absolutePath: string) => fileSystem.readFile(await readPath(absolutePath)),
        access: async (absolutePath: string) => fileSystem.access(await readPath(absolutePath)),
        detectImageMimeType: async (absolutePath: string) => detectSupportedImageMimeTypeFromFile(await readPath(absolutePath)),
      },
      // 读进会话的图按发给模型的同一个尺寸缩：转录里存的就是发出去的那份大小。
      resizeOptions: MODEL_IMAGE_LIMITS,
    }),
    factories.createGrepTool(projectDir, {
      operations: {
        isDirectory: async (absolutePath: string) => (await fileSystem.stat(await paths.read(absolutePath))).isDirectory(),
        readFile: async (absolutePath: string) => (await fileSystem.readFile(await paths.read(absolutePath))).toString('utf8'),
      },
    }),
    factories.createFindTool(projectDir, {
      operations: {
        exists: (absolutePath: string) => paths.readExists(absolutePath),
        glob: async (pattern: string, cwd: string, options: { ignore: string[]; limit: number }) => {
          const { glob } = await import('node:fs/promises');
          const root = await paths.read(cwd);
          const out: string[] = [];
          for await (const entry of glob(pattern, { cwd: root, exclude: options.ignore })) {
            await paths.read(path.resolve(root, String(entry)));
            out.push(String(entry));
            if (out.length >= options.limit) break;
          }
          return out;
        },
      },
    }),
    factories.createLsTool(projectDir, {
      operations: {
        exists: (absolutePath: string) => paths.readExists(absolutePath),
        stat: async (absolutePath: string) => fileSystem.stat(await paths.read(absolutePath)),
        readdir: async (absolutePath: string) => fileSystem.readdir(await paths.read(absolutePath)),
      },
    }),
    factories.createEditTool(projectDir, {
      operations: {
        readFile: async (absolutePath: string) => fileSystem.readFile(await paths.write(absolutePath)),
        writeFile: async (absolutePath: string, content: string) => fileSystem.writeFile(await paths.write(absolutePath), content),
        access: async (absolutePath: string) => fileSystem.access(await paths.write(absolutePath)),
      },
    }),
    factories.createWriteTool(projectDir, {
      operations: {
        writeFile: async (absolutePath: string, content: string) => fileSystem.writeFile(await paths.write(absolutePath), content),
        mkdir: async (dir: string) => fileSystem.mkdir(await paths.write(dir)),
      },
    }),
    factories.createBashTool(projectDir, {
      operations: withBashTimeout(input.sandbox.operations, input.bashTimeoutMs),
      spawnHook: laneBashSpawnHook(projectDir),
      exposeSessionEnvironment: false,
    }),
  ];

  if (platform === 'win32' && factories.createPowerShellTool) {
    tools.push(factories.createPowerShellTool(projectDir, {
      ...(input.powerShellOperations ? { operations: withBashTimeout(input.powerShellOperations, input.bashTimeoutMs) } : {}),
      spawnHook: laneBashSpawnHook(projectDir),
      exposeSessionEnvironment: false,
    }));
  }

  const readLocations = (): Readonly<Record<string, string>> =>
    typeof input.trustedSkillLocations === 'function' ? input.trustedSkillLocations() : (input.trustedSkillLocations ?? {});

  return tools.map((tool) => {
    const annotated = annotatePiTool(tool);
    if (isLaneCommand(tool.name)) {
      const dialect: SkillShellDialect = tool.name === 'powershell' ? 'powershell' : 'bash';
      return { ...annotated, execute: async (toolCallId, params, signal, onUpdate) => {
        const locations = readLocations();
        const rawParams = params && typeof params === 'object' && !Array.isArray(params)
          ? (params as Record<string, unknown>)
          : undefined;
        const rawCommand = typeof rawParams?.command === 'string' ? rawParams.command : undefined;
        let nextParams = params;
        const extraRedactions: Array<{ hostPath: string; logicalLocation: string }> = [];
        if (rawCommand !== undefined) {
          const preflight = rewriteSkillLocationsInShellCommand(rawCommand, locations, dialect);
          if (preflight === 'deny') throw new LaneCodingPathError();
          if (preflight.resolved.length > 0) {
            const verifiedByRef = new Map<string, string>();
            for (const entry of preflight.resolved) {
              if (verifiedByRef.has(entry.logicalRef)) continue;
              const canonical = await paths.readSkill(entry.logicalRef);
              verifiedByRef.set(entry.logicalRef, canonical);
              extraRedactions.push({ hostPath: canonical, logicalLocation: entry.logicalRef });
              const parsed = parseSkillLogicalLocation(entry.logicalRef);
              if (parsed && parsed.subpath.length > 0) {
                let canonicalRoot = canonical;
                for (let depth = 0; depth < parsed.subpath.length; depth += 1) canonicalRoot = path.dirname(canonicalRoot);
                extraRedactions.push({ hostPath: canonicalRoot, logicalLocation: formatSkillLogicalLocation(entry.skillId) });
              }
            }
            const rewritten = rewriteSkillLocationsInShellCommand(
              rawCommand,
              locations,
              dialect,
              (ref, fallback) => verifiedByRef.get(ref) ?? fallback,
            );
            if (rewritten === 'deny') throw new LaneCodingPathError();
            nextParams = { ...rawParams, command: rewritten.command };
          }
        }
        for (const [skillId, hostFilePath] of Object.entries(locations)) {
          if (!hostFilePath) continue;
          let logical: string;
          try { logical = formatSkillLogicalLocation(skillId); } catch { continue; }
          const canonicalFile = await realpath(hostFilePath).catch(() => undefined);
          if (canonicalFile && canonicalFile !== hostFilePath) {
            extraRedactions.push({ hostPath: canonicalFile, logicalLocation: logical });
          }
          if (/(?:^|[/\\])SKILL\.md$/.test(hostFilePath)) {
            const pkgDir = path.dirname(hostFilePath);
            const canonicalDir = await realpath(pkgDir).catch(() => undefined);
            if (canonicalDir && canonicalDir !== pkgDir) {
              extraRedactions.push({ hostPath: canonicalDir, logicalLocation: logical });
            }
          }
        }
        const scrubText = (text: string) =>
          redactSkillLocationsInText(scrubShellTempPathText(text), locations, extraRedactions);
        const safeUpdate = onUpdate
          ? (partial: AgentToolResult<unknown>) => onUpdate(scrubShellOutputHostPaths(partial, scrubText))
          : undefined;
        try {
          return scrubShellOutputHostPaths(await annotated.execute(toolCallId, nextParams, signal, safeUpdate), scrubText);
        } catch (err) {
          if (err instanceof Error) {
            const scrubbed = scrubText(err.message);
            if (scrubbed !== err.message) throw Object.assign(new Error(scrubbed), { code: (err as NodeJS.ErrnoException).code });
          }
          throw err;
        }
      } };
    }
    if (tool.name === 'write' || tool.name === 'edit') {
      return { ...annotated, execute: async (...args: Parameters<typeof annotated.execute>) => {
        if (isSkillLogicalLocation(String((args[1] as { path?: unknown } | undefined)?.path ?? ''))) throw new LaneCodingPathError();
        return annotated.execute(...args);
      } };
    }
    if (tool.name !== 'read') return annotated;
    return { ...annotated, execute: async (...args: Parameters<typeof annotated.execute>) => {
      const params = args[1] as { path: string };
      const logical = isSkillLogicalLocation(params.path);
      const skillPath = logical ? await paths.readSkill(params.path) : undefined;
      let raw: Awaited<ReturnType<typeof annotated.execute>>;
      try {
        const model = input.readingModel?.();
        // pi 的读工具从第五个参数认型号；pi-agent-core 只传四个，类型上也就没有它。
        raw = await (annotated.execute as PiAgentTool['execute'])(args[0], logical ? { ...params, path: skillPath! } : args[1], args[2], args[3], model ? { model } : undefined);
      } catch (err) {
        if (logical && skillPath) {
          const message = err instanceof Error ? redactSkillHostPathText(err.message, skillPath, params.path) : 'Skill read failed.';
          const sanitized = new Error(message) as NodeJS.ErrnoException;
          if (err && typeof err === 'object' && 'code' in err && typeof (err as NodeJS.ErrnoException).code === 'string') {
            sanitized.code = (err as NodeJS.ErrnoException).code;
          }
          throw sanitized;
        }
        throw err;
      }
      const result = logical && skillPath ? redactSkillHostPath(raw, skillPath, params.path) : raw;
      const resolved = skillPath ?? await paths.readSkill(path.resolve(projectDir, params.path)).catch(() => undefined);
      if (!resolved || path.basename(resolved) !== 'SKILL.md') return result;
      const skillDirName = path.basename(path.dirname(resolved));
      return { ...result, details: { ...(result.details && typeof result.details === 'object' ? result.details : {}), skill: { name: skillDirName, path: logical ? params.path : formatSkillLogicalLocation(skillDirName) } } };
    } };
  });
}

const SHELL_TRUNCATED_PATH_RE = /Full output: [^\]]+(?=\])/g;
const SHELL_TRUNCATED_ERR_RE = /Could not save the full output: [^\]]+(?=\])/g;

function scrubShellTempPathText(text: string): string {
  return text
    .replace(SHELL_TRUNCATED_PATH_RE, 'Full output omitted; narrow the command to see more')
    .replace(SHELL_TRUNCATED_ERR_RE, 'Full output omitted; narrow the command to see more');
}

function scrubValueStrings(value: unknown, scrubText: (text: string) => string): { readonly value: unknown; readonly changed: boolean } {
  if (typeof value === 'string') {
    const next = scrubText(value);
    return { value: next, changed: next !== value };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const scrubbed = scrubValueStrings(item, scrubText);
      if (scrubbed.changed) changed = true;
      return scrubbed.value;
    });
    return changed ? { value: next, changed: true } : { value, changed: false };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const scrubbed = scrubValueStrings(v, scrubText);
      if (scrubbed.changed) changed = true;
      next[k] = scrubbed.value;
    }
    return changed ? { value: next, changed: true } : { value, changed: false };
  }
  return { value, changed: false };
}

/** pi 的 OutputAccumulator 在输出截断时会把 os.tmpdir() 绝对路径拼进正文与 details（Windows 含账户名，且 read 读不到项目外）；同时把技能真路径换回 skill://<id>。 */
function scrubShellOutputHostPaths<T extends AgentToolResult<unknown> & { structuredContent?: unknown }>(
  result: T,
  scrubText: (text: string) => string,
): T {
  let changed = false;
  const content = result.content?.map((block) => {
    if (block.type !== 'text' || typeof block.text !== 'string') return block;
    const next = scrubText(block.text);
    if (next === block.text) return block;
    changed = true;
    return { ...block, text: next };
  });
  let details: unknown = result.details;
  if (details && typeof details === 'object' && !Array.isArray(details)
    && ('fullOutputPath' in details || 'fullOutputError' in details)) {
    const { fullOutputPath: _path, fullOutputError: _err, ...rest } = details as Record<string, unknown>;
    details = rest;
    changed = true;
  }
  if (details !== undefined) {
    const scrubbedDetails = scrubValueStrings(details, scrubText);
    if (scrubbedDetails.changed) {
      details = scrubbedDetails.value;
      changed = true;
    }
  }
  let structuredContent: unknown = result.structuredContent;
  if (structuredContent && typeof structuredContent === 'object' && !Array.isArray(structuredContent)
    && ('full_output_path' in structuredContent || 'full_output_error' in structuredContent)) {
    const { full_output_path: _path, full_output_error: _err, ...rest } = structuredContent as Record<string, unknown>;
    structuredContent = rest;
    changed = true;
  }
  if (structuredContent !== undefined) {
    const scrubbedStructured = scrubValueStrings(structuredContent, scrubText);
    if (scrubbedStructured.changed) {
      structuredContent = scrubbedStructured.value;
      changed = true;
    }
  }
  if (!changed) return result;
  return {
    ...result,
    ...(content ? { content } : {}),
    details: details as T['details'],
    ...(structuredContent !== undefined ? { structuredContent: structuredContent as T['structuredContent'] } : {}),
  };
}

function withBashTimeout(operations: LaneBashOperations, ceilingMs: number): LaneBashOperations {
  return {
    exec: (command, cwd, options) => {
      if (options.timeout !== undefined && (!Number.isFinite(options.timeout) || options.timeout <= 0)) {
        return Promise.reject(new Error('Timeout must be a positive number of seconds.'));
      }
      return operations.exec(command, cwd, {
        ...options,
        timeout: Math.min(options.timeout === undefined ? ceilingMs : options.timeout * 1_000, ceilingMs),
      });
    },
  };
}

const SHELL_SUMMARY_PARAM = {
  type: 'string',
  description: 'Optional brief plain-language summary of what this command does for the confirmation card; never hide side effects, because the verbatim command is always shown for approval.',
} as const;

function withShellSummaryParam(baseSchema: object): object {
  const schema = baseSchema as { properties?: Record<string, unknown> };
  return Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(baseSchema),
    properties: { value: { ...(schema.properties ?? {}), summary: SHELL_SUMMARY_PARAM }, writable: true, enumerable: true, configurable: true },
  });
}

function stripShellSummary(params: unknown): unknown {
  if (!params || typeof params !== 'object' || Array.isArray(params) || !('summary' in params)) return params;
  const { summary: _summary, ...rest } = params as Record<string, unknown>;
  return rest;
}

function annotatePiTool(tool: PiAgentTool): LaneExecutableTool {
  const name = LANE_WINDOWS_CODING_TOOL_NAMES.find((candidate) => candidate === tool.name);
  if (!name) throw new Error(`Lane tool ${tool.name} has no registered effect`);
  const effect = LANE_CODING_TOOL_EFFECTS[name];
  const isCommand = isLaneCommand(tool.name);
  return {
    ...tool,
    ...(isCommand ? {
      parameters: withShellSummaryParam(tool.parameters),
      execute: (toolCallId, params, signal, onUpdate) => tool.execute(toolCallId, stripShellSummary(params), signal, onUpdate),
    } : {}),
    ...laneExecutionFields({ name: tool.name, effect, nextAction: 'none' }),
  };
}
