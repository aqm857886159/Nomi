// Nomi supplies trusted package roots; model paths never add authority.
import path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import { LaneDomainFailure, renderLaneToolFailure } from '../shared/agentLane/laneToolContract.js';
import { resolveSkillLogicalTarget } from '../shared/skillKey.js';
import { workspaceNomiDir } from '../workspace/workspacePaths.js';

export const CODING_ACCESS_REQUIRED = 'Request coding before accessing project files. Call nomi_request_tools({ group: "coding" }), then retry.';

/**
 * 越界拒绝。**不带本机绝对路径**（2026-09-17）。
 *
 * 原来后半句是 `Writes must remain under ${projectDir}`，而 `projectDir` 是用户真实的绝对
 * 项目目录（`/Users/<名字>/Documents/Nomi Projects/…`）。这句话进的是**模型可见、面板可见**的
 * 工具结果，于是每一次包容拒绝都无条件把用户的主目录名和项目名一起送出去——
 * 和「工具结果不带本机绝对路径」那条承诺直接冲突（设置里那句「通知只显示状态与安全深链，
 * 不显示本地绝对路径」是同一条）。
 *
 * 它也**没有帮上模型**：模型需要知道的是「用项目相对路径」，不是那个绝对前缀长什么样；
 * pi 已把相对路径解析成本机绝对路径。拒绝只带可执行的路径规则，调用由 toolCallId 标识。
 */
export class LaneCodingPathError extends LaneDomainFailure {
  constructor() {
    super({
      code: 'coding_access_denied',
      message: 'The requested path is outside this project or its permitted read-only Skill packages. Writes must stay inside the project.',
      nextAction: 'Use a path relative to the project root, or read a Skill at the exact installed location listed in available_skills or returned by search_library.',
    });
    this.message = renderLaneToolFailure(this.failure);
    this.name = 'LaneCodingPathError';
  }
}

/** 工程文件只有应用自己写。读照常放行；改项目走对应的工具。 */
class LaneProjectDataWriteError extends LaneDomainFailure {
  constructor() {
    super({
      code: 'coding_access_denied',
      message: 'Files under .nomi are saved by Nomi itself while the project is open, so nothing was written.',
      nextAction: 'Change the project with the canvas, script or timeline tools. If none of them can do it, tell the user what to change by hand.',
    });
    this.message = renderLaneToolFailure(this.failure);
    this.name = 'LaneProjectDataWriteError';
  }
}

function within(target: string, root: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** @internal 只给测试用 */
export function containPath(absolutePath: string, projectDir: string): string {
  const target = path.resolve(absolutePath);
  if (!within(target, path.resolve(projectDir))) throw new LaneCodingPathError();
  return target;
}

/** Resolve missing write targets through the nearest existing parent, including mkdir's nested parents. */
async function canonicalTarget(target: string, missing: boolean): Promise<string> {
  try { return await realpath(target); } catch (cause) {
    if (!missing || (cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
    const entry = await lstat(target).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? undefined : Promise.reject(error)));
    // ENOENT is also returned for an existing symlink whose destination is missing. Treating
    // that link as a new ordinary file would let writeFile follow it outside the pinned root.
    if (entry?.isSymbolicLink()) throw new Error('Cannot write through a dangling symbolic link.', { cause });
    const parent = path.dirname(target);
    if (parent === target) throw cause;
    return path.join(await canonicalTarget(parent, true), path.basename(target));
  }
}

/**
 * 可信技能包根：**可以给一个来源，不必给一份快照**（与 `OpenLaneOptions` 上 `attachments` / `systemPrompt`
 * 同一条纪律）。理由是用户会在会话中途导入技能：那一刻模型的索引里多了一条，而
 * `read` 允许越出项目的根如果还是开 lane 时那一份，就会出现「提示词里有这条技能、读它却越界」。
 * 索引与根来自同一个 `LaneSkillIndexSource`，所以「看得见 = 读得到」是结构事实。
 */
export type LaneTrustedSkillRoots = readonly string[] | (() => readonly string[])
export type LaneTrustedSkillLocations = Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)

export async function createLaneCodingPaths(projectDir: string, trustedSkillRoots: LaneTrustedSkillRoots = [], trustedSkillLocations: LaneTrustedSkillLocations = {}) {
  if (!path.isAbsolute(projectDir)) throw new Error('Coding roots must be trusted absolute paths.');
  // Only the user-configured project may be a link. Never re-resolve it to grant new authority.
  const project = { lexical: path.resolve(projectDir), canonical: await realpath(projectDir) };
  const pin = async (root: string) => {
    if (!path.isAbsolute(root)) throw new Error('Coding roots must be trusted absolute paths.');
    // 一个根本身就是软链，等于把它指向的任何地方变成可读区。索引层已经拒过一次
    // （`laneInstalledSkills.mts`），这里再拒一次：这是判越界的那一层，它不该依赖上游记得校验。
    if ((await lstat(root)).isSymbolicLink()) throw new Error('Coding roots must not be symbolic links.');
    return { lexical: path.resolve(root), canonical: await realpath(root) };
  };
  const listRoots = () => [...new Set(typeof trustedSkillRoots === 'function' ? trustedSkillRoots() : trustedSkillRoots)].sort();
  /**
   * **每个根只 canonicalize 一次，就在它第一次出现的那一刻。**
   *
   * 两条性质要同时成立，它们看起来打架但并不：
   *   · 根的**集合**是活的——用户中途导入一个技能，新根下一个回合就该可读；
   *   · 已经认下的那个根**不许重新解析**——把一个已信任的目录换成指向别处的软链，
   *     不该让它悄悄变成一块新的可读区（`lane-native-paths` 里那条「装配之后被换成软链」的用例）。
   * 所以这里是一张 `lexical → pinned` 的表：表里有的直接用，表里没有的现在 pin 一次，
   * 不在当前名单里的移出去。realpath 只为真正新出现的根付一次。
   */
  const pinned = new Map<string, Awaited<ReturnType<typeof pin>>>();
  const pinRoot = async (root: string) => {
    // 一个刚被删掉的技能根解析不出来。它不是越权信号，是「它不在了」——把它从名单里去掉，
    // 而不是让这条 lane 之后每一次 read 都炸。
    try { pinned.set(root, await pin(root)); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
    }
  };
  // 装配期的那一批立刻 pin：晚一步 pin 就等于把「装配之后再换软链」这条路留着。
  for (const root of listRoots()) await pinRoot(path.resolve(root));
  const skillRoots = async () => {
    const roots = listRoots().map((root) => path.resolve(root));
    const current = new Set(roots);
    for (const key of [...pinned.keys()]) if (!current.has(key)) pinned.delete(key);
    for (const root of roots) if (!pinned.has(root)) await pinRoot(root);
    return roots.flatMap((root) => { const entry = pinned.get(root); return entry ? [entry] : []; });
  };
  const check = async (targetPath: string, writing: boolean, missing = false, access: 'project' | 'skill' | 'locked' = 'project'): Promise<string> => {
    const locations = typeof trustedSkillLocations === 'function' ? trustedSkillLocations() : trustedSkillLocations;
    const logical = resolveSkillLogicalTarget(targetPath, locations, writing);
    if (logical === 'deny') throw new LaneCodingPathError();
    const resolved = logical ? (logical.subpath.length ? path.join(path.dirname(logical.filePath), ...logical.subpath) : logical.filePath) : targetPath;
    const requiredRoot = logical ? path.resolve(path.dirname(logical.filePath)) : undefined;
    const target = path.resolve(resolved);
    const skills = await skillRoots();
    const allowed = writing ? [project] : (access === 'skill' || logical) ? skills : [project, ...skills];
    // Canonical aliases (e.g. /var -> /private/var) remain usable after pi resolves a previous path.
    const roots = allowed.filter((root) => (within(target, root.lexical) || within(target, root.canonical))
      && (!requiredRoot || root.lexical === requiredRoot || root.canonical === requiredRoot));
    if (!roots.length) throw new LaneCodingPathError();
    // A Skill installed inside the project still owns its own boundary. A link out
    // of that package must not inherit authority from the enclosing project.
    const packageRoots = roots.filter(root => root !== project);
    const lockedProject = access === 'locked' && !packageRoots.length;
    const boundary = access === 'locked' && packageRoots.length ? packageRoots : roots;
    const internal = within(target, workspaceNomiDir(project.lexical)) || within(target, workspaceNomiDir(project.canonical));
    if (access === 'locked' && internal) throw new LaneCodingPathError();
    if (writing && internal) throw new LaneProjectDataWriteError();
    const canonical = await canonicalTarget(target, missing || lockedProject).catch((cause: NodeJS.ErrnoException) => {
      if (logical && cause.code === 'ENOENT') throw Object.assign(new Error(`ENOENT: no such file or directory, open '${targetPath}'`), { code: 'ENOENT' });
      throw logical || lockedProject ? new LaneCodingPathError() : cause;
    });
    if (writing && skills.some((root) => within(canonical, root.canonical))) throw new LaneCodingPathError();
    if (!boundary.some((root) => within(canonical, root.canonical))) throw new LaneCodingPathError();
    if (access === 'locked' && within(canonical, workspaceNomiDir(project.canonical))) throw new LaneCodingPathError();
    if (lockedProject) {
      throw new LaneDomainFailure({ code: 'coding_access_denied', message: CODING_ACCESS_REQUIRED,
        nextAction: 'Keep using project-relative paths after unlocking.' });
    }
    if (writing && within(canonical, workspaceNomiDir(project.canonical))) throw new LaneProjectDataWriteError();
    return canonical;
  };
  return {
    projectDir: project.canonical,
    read: (target: string, unlocked = true) => check(target, false, false, unlocked ? 'project' : 'locked'),
    readSkill: (target: string) => check(target, false, false, 'skill'),
    write: (target: string) => check(target, true, true),
    readExists: async (target: string) => {
      try { await check(target, false); return true; } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw cause;
      }
    },
  };
}
