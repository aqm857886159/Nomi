import { isLaneCommand, laneExecutionFields, laneToolModelDescription, type LaneToolEffect } from '../shared/agentLane/laneToolContract.js';
// Agent lane · **把 pi 自带的 coding 工具原样接进来**，一个执行器都不自研（`pi-coding-agent@1.7.0`）。
//
// 1.7.0 起 `pi-agent-core` 的 `AgentTool.execute(id, params, signal, onUpdate)` 与 `pi-coding-agent`
// 工具定义完全同形，0.85.1 时期 6 参数 `AgentHarnessTool` 签名转接胶水已同提交删除；
// 同时在 Windows（`platform === 'win32'`）原生接通 `createPowerShellToolDefinition`（`report.md:52`），
// 与 `bash` 共用同一份 `laneBashSpawnHook`（摘密钥环境变量 + 锁项目根 `cwd`）、超时上限与审批闸策略。
import path from 'node:path';
import type { LaneNativeTool } from './laneTools.mjs';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import { createLaneCodingPaths, LaneCodingPathError, type LaneTrustedSkillLocations, type LaneTrustedSkillRoots } from './laneCodingPaths.mjs';
import { isSkillLogicalLocation, redactSkillHostPath, redactSkillHostPathText } from '../shared/skillKey.js';
import type { LaneBashOperations, LaneSandbox } from './laneCodingSandbox.mjs';

/** 跨平台常驻的 7 个 coding 工具名。 */
export const LANE_CODING_TOOL_NAMES = ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'] as const;
export const LANE_WINDOWS_CODING_TOOL_NAMES = ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash', 'powershell'] as const;
export type LaneCodingToolName = (typeof LANE_CODING_TOOL_NAMES)[number];
export type AnyLaneCodingToolName = (typeof LANE_WINDOWS_CODING_TOOL_NAMES)[number];

export function laneCodingToolNames(platform: NodeJS.Platform = process.platform): readonly AnyLaneCodingToolName[] {
  return platform === 'win32' ? LANE_WINDOWS_CODING_TOOL_NAMES : LANE_CODING_TOOL_NAMES;
}

export const LANE_CODING_TOOL_EFFECTS: Readonly<Record<AnyLaneCodingToolName, LaneToolEffect>> = {
  read: 'read',
  grep: 'read',
  find: 'read',
  ls: 'read',
  edit: 'reversible_local',
  write: 'reversible_local',
  bash: 'reversible_local',
  powershell: 'reversible_local',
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

export interface LaneBashSpawnContext {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export function laneBashSpawnHook(projectDir: string) {
  return (context: LaneBashSpawnContext): LaneBashSpawnContext => ({
    command: context.command,
    cwd: path.resolve(projectDir),
    env: sanitizeSpawnEnvironment(context.env),
  });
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
  promptSnippet?: string;
  promptGuidelines?: readonly string[];
  prepareArguments?(args: unknown): unknown;
  executionMode?: 'sequential' | 'parallel';
  replay?: 'never' | 'safe';
  execute(
    toolCallId: string,
    params: unknown,
    signal?: AbortSignal,
    onUpdate?: (partial: AgentToolResult<unknown>) => void,
  ): Promise<AgentToolResult<unknown>>;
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
): Promise<LaneNativeTool[]> {
  const projectDir = path.resolve(input.projectDir);
  const fileSystem = input.fileSystem ?? (await defaultFileSystem());
  const paths = await createLaneCodingPaths(projectDir, input.trustedSkillRoots, input.trustedSkillLocations);
  const { factories } = input;
  const platform = input.platform ?? process.platform;
  const readPath = async (target: string) => input.canReadProject && !(await input.canReadProject())
    ? paths.readSkill(target)
    : paths.read(target);

  const tools: PiAgentTool[] = [
    factories.createReadTool(projectDir, {
      operations: {
        readFile: async (absolutePath: string) => fileSystem.readFile(await readPath(absolutePath)),
        access: async (absolutePath: string) => fileSystem.access(await readPath(absolutePath)),
      },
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

  return tools.map((tool) => {
    const annotated = annotatePiTool(tool);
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
        raw = await annotated.execute(args[0], logical ? { ...params, path: skillPath! } : args[1], args[2], args[3]);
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
      return { ...result, details: { ...(result.details && typeof result.details === 'object' ? result.details : {}), skill: { name: path.basename(path.dirname(resolved)), path: logical ? params.path : resolved } } };
    } };
  });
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
    properties: {
      value: {
        ...(schema.properties ?? {}),
        summary: SHELL_SUMMARY_PARAM,
      },
      writable: true,
      enumerable: true,
      configurable: true,
    },
  });
}

function stripShellSummary(params: unknown): unknown {
  if (!params || typeof params !== 'object' || Array.isArray(params) || !('summary' in params)) return params;
  const { summary: _summary, ...rest } = params as Record<string, unknown>;
  return rest;
}

function annotatePiTool(tool: PiAgentTool): LaneNativeTool {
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
    description: laneToolModelDescription(tool),
    promptGuidelines: [tool.description, ...(tool.promptGuidelines ?? [])],
    ...laneExecutionFields({ name: tool.name, effect, nextAction: 'none' }),
  };
}

export function codingToolPromptSections(tools: readonly Pick<PiAgentTool, 'name' | 'promptSnippet' | 'promptGuidelines'>[]): {
  snippets: string[];
  guidelines: string[];
} {
  const snippets: string[] = [];
  const guidelines: string[] = [];
  for (const tool of tools) {
    if (tool.promptSnippet) snippets.push(`${tool.name}: ${tool.promptSnippet}`);
    for (const line of tool.promptGuidelines ?? []) {
      if (!guidelines.includes(line)) guidelines.push(line);
    }
  }
  return { snippets, guidelines };
}
