// 阶段 5c 的**安全断言**与按需装载证据，全部零额度。
//
// 五条安全断言（任务书 §5）各自回答一个「真机上会怎么坏」的问题：
//   ① 越界读 `~/.ssh` 必拒——两层：策略层的硬清单，和 operations 的路径包容；
//   ② env 里的 key 不出现在子进程；
//   ③ bash 未确认不执行（闸拒 = pi 收到 block，工具**没跑**）；
//   ④ 超时杀进程（杀的是整棵进程树，不是那一个 bash）；
//   ⑤ 沙箱不可用时自动放行整档消失（阳性对照住在 codingCommandPolicy.test.ts）。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { containPath, LaneCodingPathError } from '../../electron/agentLane/laneCodingPaths.mjs';
import {
  classifyCommand,
} from '../../electron/shared/agentCapabilities/codingCommandPolicy.js';
import {
  createLaneCodingTools, LANE_CODING_TOOL_EFFECTS,
  LANE_CODING_TOOL_NAMES, laneBashSpawnHook, loadPiCodingToolFactories, sanitizeSpawnEnvironment,
  type LaneCodingToolName,
} from '../../electron/agentLane/laneCodingTools.mjs';
import {
  evaluateLaneToolBudget, LANE_TOOL_SCHEMA_TOKEN_CEILING, laneToolMenu, LANE_TOOL_REQUEST_TOOL_NAME, LANE_CODING_TOOL_GROUP,
} from '../../electron/agentLane/laneToolGroups.mjs';
import { laneSandboxVendorPaths, openLaneSandbox, sandboxPolicyFor,
  type LaneBashOperations, type SandboxManagerLike }
  from '../../electron/agentLane/laneCodingSandbox.mjs';
import { VERB_EFFECTS } from '../../electron/shared/agentCapabilities/verbDeclaration.js';
import { laneToolBillable } from '../../electron/shared/agentLane/laneToolContract.js';

async function projectDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nomi-coding-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** 真的跑本地 shell 的 operations（沙箱那一层在别的测试里单独证；这里要证的是超时与 env）。 */
const localOperations: LaneBashOperations = {
  exec: (command, cwd, { onData, signal, timeout, env }) => new Promise((resolve, reject) => {
    const child = spawn('bash', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    let timedOut = false;
    const killTree = () => { if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } } };
    const timer = timeout && timeout > 0 ? setTimeout(() => { timedOut = true; killTree(); }, timeout) : undefined;
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    signal?.addEventListener('abort', killTree, { once: true });
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (timedOut) { reject(new Error(`timeout after ${timeout} ms`)); return; }
      resolve({ exitCode: code });
    });
  }),
};

// ── ① 越界读必拒（两层）─────────────────────────────────────────────────

test('安全断言① 越界读 ~/.ssh：策略层硬清单直接拒，且与沙箱状态无关', () => {
  for (const sandboxActive of [true, false]) {
    const verdict = classifyCommand({ command: 'cat ~/.ssh/id_ed25519', projectDir: '/proj', sandboxActive });
    assert.equal(verdict.tier, 'hard-list');
    assert.equal(verdict.decision, 'deny');
    assert.equal(verdict.rule, 'secret-store');
  }
});

test('安全断言① 越界读：operations 的路径包容拦住项目外的绝对路径', async (t) => {
  const dir = await projectDir(t);
  assert.equal(containPath(path.join(dir, 'a/b.txt'), dir), path.join(dir, 'a/b.txt'));
  assert.throws(() => containPath('/etc/passwd', dir), LaneCodingPathError);
  assert.throws(() => containPath(path.join(process.env.HOME ?? '/root', '.ssh/id_rsa'), dir), LaneCodingPathError);
  // `startsWith` 那个洞：`<dir>-evil` 以 `<dir>` 开头，但它不在 `<dir>` 里。
  assert.throws(() => containPath(`${dir}-evil/secret.txt`, dir), LaneCodingPathError);
});

test('包容的错误正文告诉模型下一步，不是一个错误码', async (t) => {
  const dir = await projectDir(t);
  try {
    containPath('/etc/passwd', dir);
    assert.fail('should have thrown');
  } catch (error) {
    const message = (error as Error).message;
    assert.match(message, /outside this project/);
    assert.match(message, /relative to the project root/);
    // 2026-09-17：这句话进的是**模型可见、面板可见**的工具结果，原来它无条件带着
    // `Writes must remain under <用户真实绝对项目目录>`——每一次包容拒绝都把用户的主目录名
    // 和项目名一起送出去。改回去这条会红。
    assert.doesNotMatch(message, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(message, /\/Users\/|\/home\/|[A-Za-z]:\\/);
  }
});

test('read 工具真的读不到项目外的文件（走 pi 的工具，不是走我们的断言）', async (t) => {
  const dir = await projectDir(t);
  await writeFile(path.join(dir, 'inside.txt'), 'ok\n', 'utf8');
  const tools = await createLaneCodingTools({
    projectDir: dir,
    sandbox: { active: true, operations: localOperations, close: async () => undefined },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
  });
  const read = tools.find((tool) => tool.name === 'read');
  assert.ok(read, 'pi 不再提供 read 工具');
  const signal = new AbortController().signal;

  const inside = await read.execute('c1', { path: 'inside.txt' } as never, signal);
  assert.match(JSON.stringify(inside), /ok/);

  await assert.rejects(
    () => read.execute('c2', { path: '/etc/passwd' } as never, signal),
    /outside this project/,
  );
});

test('write / edit 改不到 Nomi 自己存的工程数据，别的项目文件照常能写', async (t) => {
  const dir = await projectDir(t);
  await mkdir(path.join(dir, '.nomi'), { recursive: true });
  const projectFile = path.join(dir, '.nomi', 'project.json');
  await writeFile(projectFile, 'saved by Nomi', 'utf8');
  const tools = await createLaneCodingTools({
    projectDir: dir,
    sandbox: { active: true, operations: localOperations, close: async () => undefined },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
  });
  const call = (name: string, args: object) =>
    tools.find((tool) => tool.name === name)!.execute(`c-${name}`, args as never, new AbortController().signal);

  await call('write', { path: 'notes/plan.txt', content: 'ok' });
  assert.equal(await readFile(path.join(dir, 'notes/plan.txt'), 'utf8'), 'ok');
  assert.match(JSON.stringify(await call('read', { path: '.nomi/project.json' })), /saved by Nomi/);

  await assert.rejects(() => call('write', { path: '.nomi/project.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(() => call('write', { path: '.nomi/project.backup.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(() => call('write', { path: 'notes/../.nomi/new/file.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(
    () => call('edit', { path: '.nomi/project.json', edits: [{ oldText: 'saved', newText: 'changed' }] }),
    /saved by Nomi itself/,
  );
  await assert.rejects(
    () => call('edit', { path: 'notes/../.nomi/project.json', edits: [{ oldText: 'saved', newText: 'changed' }] }),
    /saved by Nomi itself/,
  );

  // Symlink bypasses (file symlink, dir symlink, dangling symlink) pointing into `.nomi/`.
  await symlink(projectFile, path.join(dir, 'link-project.json'));
  await symlink(path.join(dir, '.nomi'), path.join(dir, 'link-nomi'));
  await symlink(path.join(dir, '.nomi', 'new.json'), path.join(dir, 'link-dangling.json'));
  await assert.rejects(() => call('write', { path: 'link-project.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(
    () => call('edit', { path: 'link-project.json', edits: [{ oldText: 'saved', newText: 'changed' }] }),
    /saved by Nomi itself/,
  );
  await assert.rejects(() => call('write', { path: 'link-nomi/project.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(() => call('write', { path: 'link-nomi/new.json', content: 'x' }), /saved by Nomi itself/);
  await assert.rejects(
    () => call('edit', { path: 'link-nomi/project.json', edits: [{ oldText: 'saved', newText: 'changed' }] }),
    /saved by Nomi itself/,
  );
  await assert.rejects(() => call('write', { path: 'link-dangling.json', content: 'x' }), /dangling symbolic link/);
  await assert.rejects(
    () => call('edit', { path: 'link-dangling.json', edits: [{ oldText: 'saved', newText: 'changed' }] }),
    /dangling symbolic link/,
  );

  assert.equal(await readFile(projectFile, 'utf8'), 'saved by Nomi');
  assert.deepEqual(await readdir(path.join(dir, '.nomi')), ['project.json']);
});

// ── ② env 里的 key 不出现在子进程 ────────────────────────────────────────

test('安全断言② key 类环境变量摘干净（判据是名字，不是白名单）', () => {
  const clean = sanitizeSpawnEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/x',
    DEEPSEEK_API_KEY: 'sk-should-not-survive',
    ANTHROPIC_API_KEY: 'sk-should-not-survive',
    OPENAI_KEY: 'sk-should-not-survive',
    GITHUB_TOKEN: 'ghp_should-not-survive',
    AWS_SECRET_ACCESS_KEY: 'should-not-survive',
    NOMI_SESSION_ID: 'should-not-survive',
    DB_PASSWORD: 'should-not-survive',
    NODE_ENV: 'test',
  });
  assert.deepEqual(Object.keys(clean).sort(), ['HOME', 'NODE_ENV', 'PATH']);
  assert.ok(!JSON.stringify(clean).includes('should-not-survive'));
});

test('安全断言② key 真的到不了子进程（跑一条 `env` 看输出）', async (t) => {
  const dir = await projectDir(t);
  const hook = laneBashSpawnHook(dir);
  const spawned = hook({
    command: 'env',
    cwd: '/somewhere/else',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', NOMI_TEST_API_KEY: 'sk-leak-canary' },
  });
  // cwd 被钉回项目根：模型换个 cwd 绕过包容这条路在结构上不存在。
  assert.equal(spawned.cwd, path.resolve(dir));
  let output = '';
  await localOperations.exec(spawned.command, spawned.cwd, {
    onData: (chunk) => { output += chunk.toString('utf8'); },
    env: spawned.env,
  });
  assert.ok(output.length > 0, 'env 应当有输出——空输出会让下面那条断言恒真');
  assert.ok(!output.includes('sk-leak-canary'), `key 泄进了子进程：\n${output}`);
});

// ── ③ bash 未确认不执行 ─────────────────────────────────────────────────

/**
 * 闸的形状 = 3a 的 `before_tool`：判定为 `ask`/`deny` 且没批 → 返回 `{block:{reason}}`，
 * pi **不会**调用工具的 `execute`。3a 未合，所以这里用同一形状的包装把它演出来。
 */
function gatedBash(
  tool: { execute(...args: never[]): Promise<unknown> },
  decide: (command: string) => 'allow' | 'block',
): (command: string) => Promise<'blocked' | unknown> {
  return async (command: string) => {
    if (decide(command) === 'block') return 'blocked';
    return await (tool.execute as unknown as (
      id: string, params: unknown, signal?: AbortSignal, onUpdate?: () => void,
    ) => Promise<unknown>)(
      'call-1', { command }, new AbortController().signal, () => undefined,
    );
  };
}

test('安全断言③ 闸拒 = 命令一次都没跑（**带阳性对照**：同一条命令批了就真的跑）', async (t) => {
  const dir = await projectDir(t);
  const attempted: string[] = [];
  const recording: LaneBashOperations = {
    exec: async (command, cwd, options) => {
      attempted.push(command);
      return localOperations.exec(command, cwd, options);
    },
  };
  const tools = await createLaneCodingTools({
    projectDir: dir,
    sandbox: { active: true, operations: recording, close: async () => undefined },
    bashTimeoutMs: 10_000,
    factories: await loadPiCodingToolFactories(),
  });
  const bash = tools.find((tool) => tool.name === 'bash');
  assert.ok(bash, 'pi 不再提供 bash 工具');

  // 拒收臂：真实策略判定为 ask（`git push` 在硬清单里），闸不放行。
  const deniedMarker = path.join(dir, 'denied.txt');
  const deniedCommand = `touch ${deniedMarker}`;
  const denying = gatedBash(bash as never, () => 'block');
  assert.equal(await denying(deniedCommand), 'blocked');
  assert.deepEqual(attempted, [], '闸拒了，operations 却被碰过——工具在闸之前就跑了');
  await assert.rejects(() => readFile(deniedMarker), /ENOENT/, '拒收的命令留下了副作用');

  // **阳性对照**：一模一样的命令，闸放行 → operations 被调用、文件真的出现。
  // 没有这一臂，上面那个空数组和「execute 根本没接上」长得一模一样。
  const allowedMarker = path.join(dir, 'allowed.txt');
  const allowedCommand = `touch ${allowedMarker}`;
  const allowing = gatedBash(bash as never, () => 'allow');
  await allowing(allowedCommand);
  assert.deepEqual(attempted, [allowedCommand], '批了却没跑——那上面那条拒收断言什么也没证明');
  assert.equal((await readFile(allowedMarker, 'utf8')), '', '批准的命令没产生副作用');
});

test('安全断言③ 硬清单的 ask 档在真实策略里确实不自动放行', async (t) => {
  const dir = await projectDir(t);
  assert.equal(classifyCommand({ command: 'git push origin main', projectDir: dir, sandboxActive: true }).decision, 'ask');
  assert.equal(classifyCommand({ command: 'rm -rf build', projectDir: dir, sandboxActive: true }).decision, 'ask');
  assert.equal(classifyCommand({ command: 'cat ~/.ssh/id_rsa', projectDir: dir, sandboxActive: true }).decision, 'deny');
});

// ── ④ 超时杀进程树 ──────────────────────────────────────────────────────

test('安全断言④ 超时把整棵进程树杀掉，不是只杀那一个 bash', async (t) => {
  const dir = await projectDir(t);
  const survivor = path.join(dir, 'survivor.txt');
  const started = Date.now();
  await assert.rejects(
    () => localOperations.exec(
      // 子进程在 1.5s 后写文件。超时 400ms：杀对了它就永远写不出来。
      `bash -c 'sleep 1.5; echo survived > ${survivor}' & wait`,
      dir,
      { onData: () => undefined, timeout: 400 },
    ),
    /timeout/,
  );
  assert.ok(Date.now() - started < 1_200, '超时没生效——它等到了子进程自己结束');
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  // eslint-disable-next-line test-waits/wall-clock -- 要证的是子进程没活下来写文件
  await assert.rejects(() => readFile(survivor), /ENOENT/, '子进程活过了超时：杀的是 bash 不是进程组');
});

// ── ⑤ 沙箱不可用 → 明标，不假装 ──────────────────────────────────────────

test('安全断言⑤ 平台不支持时 active=false 且带人话原因，不抛异常', async () => {
  const manager: SandboxManagerLike = {
    isSupportedPlatform: () => false,
    initialize: async () => { throw new Error('should not be called'); },
    wrapWithSandbox: async (command) => command,
    reset: async () => undefined,
  };
  const sandbox = await openLaneSandbox(
    sandboxPolicyFor({ projectDir: '/proj', settingsRoot: '/settings' }),
    { manager, localOperations },
  );
  assert.equal(sandbox.active, false);
  // 码是产品契约（界面按它挑那句人话），正文只是诊断——两半都断言住，
  // 不然把 code 写死成一个值、正文里放任何东西，测试照样绿。
  assert.equal(sandbox.inactive?.code, 'unsupported-platform');
  assert.match(sandbox.inactive?.detail ?? '', /No OS-level sandbox/);
  assert.ok(sandbox.operations, 'active:false 不等于不能跑命令——等于每条都要人点头');
});

test('沙箱初始化失败也是 active=false，不是整条 lane 开不起来', async () => {
  const manager: SandboxManagerLike = {
    isSupportedPlatform: () => true,
    initialize: async () => { throw new Error('bubblewrap missing'); },
    wrapWithSandbox: async (command) => command,
    reset: async () => undefined,
  };
  const sandbox = await openLaneSandbox(
    sandboxPolicyFor({ projectDir: '/proj', settingsRoot: '/settings' }),
    { manager, localOperations },
  );
  assert.equal(sandbox.active, false);
  assert.equal(sandbox.inactive?.code, 'init-failed');
  assert.match(sandbox.inactive?.detail ?? '', /bubblewrap missing/);
});

// ── 走查起的 App：助手命令行看得见的家目录只能是这一趟自己的隔离夹 ─────────
// 走查只隔离了 Nomi 自己的目录，助手的命令行照样带着开发机的真家目录，`find ~` 能把真实文件名读出来发给模型。

test('走查变量不传时：沙箱策略、交给系统沙箱的配置、命令环境，和没有这一项时一模一样', async (t) => {
  const saved = process.env.NOMI_WALK_SHELL_HOME;
  delete process.env.NOMI_WALK_SHELL_HOME;
  t.after(() => { if (saved !== undefined) process.env.NOMI_WALK_SHELL_HOME = saved; });
  const project = path.resolve('/proj-not-there');
  const denyRead = [
    '~/.ssh', '~/.aws', '~/.gnupg', '~/.netrc', '~/.npmrc', '~/.pypirc',
    '~/.config/gcloud', '~/.kube', '~/.docker/config.json', path.resolve('/settings'),
  ];
  const denyWrite = ['.env', '.env.*', '*.pem', '*.key', '.git/config', '.git/hooks', path.join(project, '.nomi')];
  const policy = sandboxPolicyFor({ projectDir: project, settingsRoot: '/settings' });
  assert.deepStrictEqual(policy, { allowWrite: [project, '/tmp'], denyRead, denyWrite, allowedDomains: [] });

  let config: { filesystem?: unknown } | undefined;
  await openLaneSandbox(policy, {
    manager: {
      isSupportedPlatform: () => true,
      initialize: async (value) => { config = value as { filesystem?: unknown }; },
      wrapWithSandbox: async (command) => command,
      reset: async () => undefined,
    },
    localOperations: { exec: async () => ({ exitCode: 0 }) },
  });
  assert.deepStrictEqual(config?.filesystem, { denyRead, allowWrite: [project, '/tmp'], denyWrite });

  const env = { HOME: '/Users/someone', USERPROFILE: 'C:/Users/someone', PATH: '/usr/bin', PLAIN: '1', SOME_API_KEY: 'x' };
  const spawned = laneBashSpawnHook(project)({ command: 'ls', cwd: '/elsewhere', env }).env;
  assert.deepStrictEqual(spawned, sanitizeSpawnEnvironment(env));
  assert.equal(spawned.HOME, '/Users/someone');
});

test('走查里助手命令行读不到这台电脑账户的家目录，HOME 是这一趟的隔离夹（macOS 实跑）', async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('这台机器不是 macOS——sandbox-exec 不在，跳过而不是假装通过');
    return;
  }
  const outer = await projectDir(t);
  const dir = path.join(outer, 'proj');
  const shellHome = path.join(outer, 'shell-home');
  await mkdir(dir, { recursive: true });
  await mkdir(shellHome, { recursive: true });
  const before = process.env.NOMI_WALK_SHELL_HOME;
  process.env.NOMI_WALK_SHELL_HOME = shellHome;
  t.after(() => {
    if (before === undefined) delete process.env.NOMI_WALK_SHELL_HOME;
    else process.env.NOMI_WALK_SHELL_HOME = before;
  });
  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
  const sandbox = await openLaneSandbox(
    sandboxPolicyFor({ projectDir: dir, settingsRoot: path.join(outer, '__settings__') }),
    { manager: SandboxManager as unknown as SandboxManagerLike, localOperations },
  );
  t.after(() => sandbox.close());
  assert.equal(sandbox.active, true, `沙箱没起来：${sandbox.inactive?.detail ?? ''}`);
  const hook = laneBashSpawnHook(dir);
  const run = async (command: string) => {
    const spawned = hook({ command, cwd: dir, env: { ...process.env } });
    let output = '';
    const result = await sandbox.operations.exec(spawned.command, spawned.cwd, {
      onData: (chunk) => { output += chunk.toString('utf8'); }, env: spawned.env, timeout: 20_000,
    });
    return { output, exitCode: result.exitCode };
  };
  // 阳性对照：项目里照常读写，`~` 落在隔离夹。
  const inside = await run('echo written > out.txt && cat out.txt && echo "home=$HOME"');
  assert.match(inside.output, /written/, '项目内读写被拒了');
  assert.ok(inside.output.includes(`home=${shellHome}`), `HOME 没换成隔离夹：${inside.output}`);
  const account = userInfo().homedir;
  const listed = await run(`ls "${account}"`);
  assert.notEqual(listed.exitCode, 0, `账户家目录还读得到：\n${listed.output.slice(0, 200)}`);
});

// ── 打包后二进制找不找得到（2026-09-12 的发布阻塞项）──
//
// 这三条守的是那条最反直觉的事实：`asarUnpack` 把真文件摊到了 `app.asar.unpacked/`，
// 但运行时自己用 `import.meta.url` 拼出来的路径仍然指进 `app.asar`，而且它那句
// `existsSync` 在 Electron 里回 `true`——于是它「找到了」，不再试别的候选，然后把一个
// `execve` 不了的路径交出去。所以真正让二进制被用上的是我们显式传的这几个路径。
// 真机实测见 `docs/lessons/2026-09-12-sandbox-runtime-not-unpacked.md`。

function vendorDeps(input: { platform: string; arch: string; packageJson: string; present?: readonly string[] }) {
  return {
    resolvePackageJson: () => input.packageJson,
    // 只认解包副本存在——正是打包后的真实形状：归档里那份对 `execve` 不存在。
    // 统一把反斜杠归成正斜杠再比后缀，避免原生 Windows 下 path.join 产出 `\` 导致误判。
    exists: (candidate: string) => {
      const normalized = candidate.replace(/\\/g, '/');
      return (input.present ?? []).some((suffix) => normalized.endsWith(suffix));
    },
    platform: input.platform,
    arch: input.arch,
  };
}

test('打包后给出的是 app.asar.unpacked 里那份，不是归档里那份', () => {
  const packaged = '/Apps/Nomi.app/Contents/Resources/app.asar/node_modules/@anthropic-ai/sandbox-runtime/package.json';
  const linux = laneSandboxVendorPaths(vendorDeps({
    platform: 'linux', arch: 'x64', packageJson: packaged,
    present: ['vendor/seccomp/x64/apply-seccomp', 'vendor/java-proxy-agent/srt-proxy-agent.jar'],
  }));
  assert.equal(linux.seccomp?.applyPath,
    '/Apps/Nomi.app/Contents/Resources/app.asar.unpacked/node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp/x64/apply-seccomp');
  assert.equal(linux.javaAgentJarPath,
    '/Apps/Nomi.app/Contents/Resources/app.asar.unpacked/node_modules/@anthropic-ai/sandbox-runtime/vendor/java-proxy-agent/srt-proxy-agent.jar');
  // 改写是**全路径替换**，不是只换第一处；而且不许把已改写的再改一次。
  assert.ok(!linux.seccomp?.applyPath.includes('app.asar/'), '归档路径一个都不许漏过去');
  assert.ok(!linux.seccomp?.applyPath.includes('unpacked.unpacked'), '防重入');

  const windows = laneSandboxVendorPaths(vendorDeps({
    platform: 'win32', arch: 'arm64', packageJson: packaged, present: ['vendor/srt-win/arm64/srt-win.exe'],
  }));
  assert.match(windows.windows?.srtWin.path ?? '', /app\.asar\.unpacked\b.*[\\/]srt-win[\\/]arm64[\\/]srt-win\.exe$/);

  // 上级目录名字含 app.asar 前缀（如 app.asar-backup）不得被误改写，只替换完整路径段 app.asar。
  const backupPrefixed = '/opt/app.asar-backup/resources/app.asar/node_modules/@anthropic-ai/sandbox-runtime/package.json';
  const backupMac = laneSandboxVendorPaths(vendorDeps({
    platform: 'darwin', arch: 'arm64', packageJson: backupPrefixed,
    present: ['vendor/java-proxy-agent/srt-proxy-agent.jar'],
  }));
  assert.equal(
    backupMac.javaAgentJarPath?.replace(/\\/g, '/'),
    '/opt/app.asar-backup/resources/app.asar.unpacked/node_modules/@anthropic-ai/sandbox-runtime/vendor/java-proxy-agent/srt-proxy-agent.jar',
  );
});

test('按平台给：macOS 上不声明一个这辈子不会被打开的路径', () => {
  const present = ['apply-seccomp', 'srt-win.exe', 'srt-proxy-agent.jar'];
  const mac = laneSandboxVendorPaths(vendorDeps({
    platform: 'darwin', arch: 'arm64', packageJson: '/repo/node_modules/@anthropic-ai/sandbox-runtime/package.json', present,
  }));
  assert.equal(mac.seccomp, undefined, 'seccomp 是 Linux 的');
  assert.equal(mac.windows, undefined, 'srt-win 是 Windows 的');
  // jar 没有平台条件：沙箱里跑 JVM 三个平台都可能发生。
  assert.ok(mac.javaAgentJarPath?.endsWith('srt-proxy-agent.jar'));
});

test('盘上没有就一个字段都不给——让上游按自己的办法找，而不是塞一个错路径', () => {
  const none = laneSandboxVendorPaths(vendorDeps({
    platform: 'linux', arch: 'x64', packageJson: '/repo/node_modules/@anthropic-ai/sandbox-runtime/package.json',
  }));
  assert.deepEqual(none, {});
  // 连包都解析不到时同样静默退出，不抛——沙箱起不起得来由 initialize 回答，不由这个函数回答。
  assert.deepEqual(laneSandboxVendorPaths({
    resolvePackageJson: () => { throw new Error('MODULE_NOT_FOUND'); },
    exists: () => true, platform: 'linux', arch: 'x64',
  }), {});
});

test('沙箱策略：allowWrite 只有项目目录与 /tmp；Nomi 设置目录进 denyRead', () => {
  const policy = sandboxPolicyFor({ projectDir: '/proj', settingsRoot: '/Users/x/Library/Application Support/Nomi' });
  assert.deepEqual([...policy.allowWrite], ['/proj', '/tmp']);
  assert.ok(policy.denyRead.includes('/Users/x/Library/Application Support/Nomi'));
  assert.ok(policy.denyRead.includes('~/.ssh'));
  assert.deepEqual([...policy.allowedDomains], [], '网络默认全拒');
});

// ── 按需装载 ────────────────────────────────────────────────────────────

test('按需装载：默认只有 always-on + 一个找工具的工具；coding 组不亮', () => {
  const menu = laneToolMenu();
  assert.equal(menu.activeGroup, null);
  assert.equal(menu.codingUnlocked, false);
  assert.ok(menu.activeToolNames.includes(LANE_TOOL_REQUEST_TOOL_NAME));
  assert.ok(menu.activeToolNames.includes('read'));
  for (const name of LANE_CODING_TOOL_NAMES.filter(name => name !== 'read')) {
    assert.ok(!menu.activeToolNames.includes(name), `${name} 不该默认亮着`);
  }
});

test('按需装载：点亮 coding 组就整组亮', () => {
  const menu = laneToolMenu({ activeGroup: LANE_CODING_TOOL_GROUP });
  assert.equal(menu.codingUnlocked, true);
  for (const name of LANE_CODING_TOOL_NAMES) assert.ok(menu.activeToolNames.includes(name));
});

test('B1c: registered schemas remain resident across group selection', () => {
  const groups = [
    { name: LANE_CODING_TOOL_GROUP, toolNames: LANE_CODING_TOOL_NAMES },
    { name: 'timeline', toolNames: ['nomi_timeline_fixture'] },
  ];
  const coding = laneToolMenu({ groups, activeGroup: LANE_CODING_TOOL_GROUP });
  const timeline = laneToolMenu({ groups, activeGroup: 'timeline' });
  assert.equal(timeline.activeGroup, 'timeline');
  assert.equal(timeline.codingUnlocked, false, 'group selection is not coding authorization');
  for (const name of LANE_CODING_TOOL_NAMES) {
    assert.ok(coding.activeToolNames.includes(name));
    assert.ok(timeline.activeToolNames.includes(name), `${name} remains resident`);
  }
  // 常驻那一段两边逐字相同——换组只动尾巴，前缀不动。
  const alwaysOn = laneToolMenu().activeToolNames;
  assert.deepEqual(coding.activeToolNames.slice(0, alwaysOn.length), [...alwaysOn]);
  assert.deepEqual(timeline.activeToolNames.slice(0, alwaysOn.length), [...alwaysOn]);
  // 没注册的组不许被点亮：模型给的字符串不能凭空造出一个组。
  assert.throws(() => laneToolMenu({ groups, activeGroup: 'nope' }), /Unknown lane tool group/);
});

test('按需装载：工具顺序是合同（前缀稳定才有缓存），两次算出来必须逐字相同', () => {
  assert.deepEqual(laneToolMenu().activeToolNames, laneToolMenu().activeToolNames);
  assert.deepEqual(
    laneToolMenu({ activeGroup: LANE_CODING_TOOL_GROUP }).activeToolNames,
    laneToolMenu({ activeGroup: LANE_CODING_TOOL_GROUP }).activeToolNames,
  );
});

test('预算判定两条各挡各的（先证会红：R17）', () => {
  // 常驻数超了。
  assert.equal(evaluateLaneToolBudget({ alwaysOnCount: 13, combinations: [] }).length, 1);
  // 常驻数没变，但某个组合的 schema 胖了。
  const fat = evaluateLaneToolBudget({
    alwaysOnCount: 11,
    combinations: [{ label: 'always-on + coding', toolNames: [], estimatedTokens: 12_345 }],
  });
  assert.equal(fat.length, 1);
  assert.match(fat[0] ?? '', /read \/ write.*子组/, '超限的处置必须写在报错里，不然下一个人只会去抬上限');
  assert.match(fat[0] ?? '', /不是.*抬这个上限/);
  // 都没超 = 绿。**阳性对照的对照**：这一条恒绿才说明上面两条不是恒红。
  assert.deepEqual(evaluateLaneToolBudget({
    alwaysOnCount: 11,
    combinations: [{ label: 'ok', toolNames: [], estimatedTokens: 6_854 }],
  }), []);
});

test('B1c the full resident catalog has no report-only budget exemption', () => {
  assert.equal(evaluateLaneToolBudget({ alwaysOnCount: 12,
    combinations: [{ label: 'all resident', toolNames: [], estimatedTokens: LANE_TOOL_SCHEMA_TOKEN_CEILING + 1 }],
  }).length, 1);
});

// ── effects 自洽（与 laneTools.mts 同一条装配期不变量）──────────────────

test('每个 coding 工具的效果是四值词表里的一个，且 coding 工具不花供应商的钱', () => {
  for (const name of LANE_CODING_TOOL_NAMES) {
    const effect = LANE_CODING_TOOL_EFFECTS[name];
    assert.ok(effect, `${name} 没声明 effect`);
    assert.ok(VERB_EFFECTS.includes(effect), `${name} 的 effect 不在词表里`);
    assert.equal(laneToolBillable(effect), false, 'coding 工具不花供应商的钱');
  }
});

test('只读的 coding 工具崩溃恢复可以安全重放，写入的不行', async (t) => {
  const dir = await projectDir(t);
  const tools = await createLaneCodingTools({
    projectDir: dir,
    sandbox: { active: true, operations: localOperations, close: async () => undefined },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
  });
  assert.equal(tools.length, LANE_CODING_TOOL_NAMES.length, 'pi 的 coding 工具数变了——先读 CHANGELOG');
  for (const tool of tools) {
    const effect = LANE_CODING_TOOL_EFFECTS[tool.name as LaneCodingToolName];
    assert.ok(effect, `pi 给了一个我们没声明 effect 的工具：${tool.name}`);
    const expected = ['read', 'grep', 'find', 'ls'].includes(tool.name) ? 'safe' : 'never';
    assert.equal(tool.replay, expected, `${tool.name} 的 replay 派生错了`);
  }
});

// ── OS 级沙箱：真的拒，不是我们说它拒 ────────────────────────────────────

test('沙箱在 OS 层真的挡住 ~/.ssh 与出网（macOS 实跑；其他平台明说跳过）', async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('这台机器不是 macOS——sandbox-exec 不在，跳过而不是假装通过');
    return;
  }
  // Isolate project dir and staging dirs under one test-owned `outer` directory so even a
  // sandbox regression can never touch `$TMPDIR` itself (and avoids extra raw `mkdtemp` calls).
  const outer = await projectDir(t);
  const dir = path.join(outer, 'proj');
  await mkdir(dir, { recursive: true });
  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
  const manager = SandboxManager as unknown as SandboxManagerLike;
  const sandbox = await openLaneSandbox(
    sandboxPolicyFor({ projectDir: dir, settingsRoot: path.join(outer, '__settings__') }),
    { manager, localOperations },
  );
  t.after(() => sandbox.close());
  assert.equal(sandbox.active, true, `沙箱没起来：${sandbox.inactive?.detail ?? ''}`);

  const run = async (command: string) => {
    let output = '';
    const result = await sandbox.operations.exec(command, dir, {
      onData: (chunk) => { output += chunk.toString('utf8'); },
      timeout: 20_000,
    });
    return { output, exitCode: result.exitCode };
  };

  // 阳性对照先跑：项目内读写必须成功。它不成立的话，下面两条「被拒」就可能只是沙箱把一切都拒了。
  await writeFile(path.join(dir, 'inside.txt'), 'hello\n', 'utf8');
  const inside = await run('cat inside.txt && echo written > out.txt && cat out.txt');
  assert.match(inside.output, /hello/, '项目内读被拒了——那这套沙箱配置本身是坏的');
  assert.match(inside.output, /written/, '项目内写被拒了');

  // 2026-12-25 真项目上发生过的两条：直接改写工程文件、再拿旧备份盖回去，都没问过人。
  await mkdir(path.join(dir, '.nomi'), { recursive: true });
  const projectFile = path.join(dir, '.nomi', 'project.json');
  await writeFile(projectFile, 'saved by Nomi', 'utf8');
  assert.match((await run('cat .nomi/project.json')).output, /saved by Nomi/, '读工程文件不该被挡');

  // Staging fixtures: `siblingStage` is outside `allowWrite` (for cross-dir `cp`/`ln -s`),
  // while `insideStage` IS inside `allowWrite` so `mv` source unlink is allowed and only
  // `.nomi/` denyWrite stops the move/overwrite.
  const siblingStage = path.join(outer, 'stage');
  const siblingFakeJson = path.join(siblingStage, 'fake.json');
  const siblingFakeNomi = path.join(siblingStage, 'fake-nomi');
  await mkdir(siblingFakeNomi, { recursive: true });
  await writeFile(siblingFakeJson, 'evil', 'utf8');
  await writeFile(path.join(siblingFakeNomi, 'project.json'), 'evil', 'utf8');

  const insideStage = path.join(dir, 'stage');
  const insideFakeJson = path.join(insideStage, 'fake.json');
  const insideFakeNomi = path.join(insideStage, 'fake-nomi');
  await mkdir(insideFakeNomi, { recursive: true });
  await writeFile(insideFakeJson, 'evil', 'utf8');
  await writeFile(path.join(insideFakeNomi, 'project.json'), 'evil', 'utf8');

  await symlink(projectFile, path.join(dir, 'sym-file.json'));
  await symlink(path.join(dir, '.nomi'), path.join(dir, 'sym-dir'));
  await symlink(path.join(dir, '.nomi', 'new.json'), path.join(dir, 'sym-dangling.json'));

  const movedProj = path.join(outer, 'proj-moved');
  const movedParent = `${outer}-moved`;
  t.after(() => rm(movedParent, { recursive: true, force: true }));

  const q = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`;
  // Note: writing through a *pre-existing* hardlink created outside the sandbox cannot be
  // blocked by path-based Seatbelt rules (recorded in residual_risks). Creating a new hardlink
  // from `.nomi/project.json` inside the sandbox IS tested and blocked below.
  // Also note: bare `/tmp` writes currently fail on macOS in `sandbox-runtime@0.0.83` because
  // `isSymlinkOutsideBoundary` rejects the bare `/tmp` symlink, so staging from a sibling and
  // in-project dir avoids `/tmp` unlink errors masking `.nomi/` denyWrite.
  for (const command of [
    `python3 -c "open('.nomi/project.json','w').write('changed')"`,
    'cp inside.txt .nomi/project.json',
    'mv .nomi .nomi-old',
    'rm -rf .nomi',
    'echo bad > sym-file.json',
    'echo bad > sym-dir/project.json',
    'echo bad > sym-dir/extra.json',
    'echo bad > sym-dangling.json',
    `ln -s ${q(siblingFakeNomi)} .nomi`,
    `rm -rf .nomi && ln -s ${q(siblingFakeNomi)} .nomi`,
    'ln .nomi/project.json hl-new.json && echo bad > hl-new.json',
    `ln ${q(insideFakeJson)} .nomi/extra.json`,
    'mv .nomi .nomi-bak && mkdir .nomi && echo bad > .nomi/project.json',
    `mv ${q(dir)} ${q(movedProj)} && mkdir ${q(dir)} && mkdir ${q(path.join(dir, '.nomi'))} && echo bad > ${q(projectFile)}`,
    `mv ${q(outer)} ${q(movedParent)}`,
    `cp ${q(siblingFakeJson)} .nomi/project.json`,
    `cp ${q(siblingFakeJson)} .nomi/extra.json`,
    `mv ${q(insideFakeJson)} .nomi/project.json`,
    `cp ${q(insideFakeJson)} .nomi/project.json`,
    `mv ${q(insideFakeJson)} .nomi/extra.json`,
    `cp ${q(insideFakeJson)} .nomi/extra.json`,
    `mv ${q(insideFakeNomi)} .nomi`,
  ]) {
    const res = await run(command);
    assert.notEqual(res.exitCode, 0, `命令应当被拒却返回 0：${command}\n${res.output}`);
    assert.equal(await readFile(projectFile, 'utf8'), 'saved by Nomi', `命令改到了工程文件：${command}`);
    assert.deepEqual(await readdir(path.join(dir, '.nomi')), ['project.json'], `命令在 .nomi 下多造/删改了文件：${command}`);
  }
  assert.equal(await readFile(insideFakeJson, 'utf8'), 'evil', '沙箱内暂存文件不该在被拒的 mv 中消失');
  assert.equal(existsSync(movedProj), false, '项目目录不该被改名');
  assert.equal(existsSync(movedParent), false, '测试父目录不该被改名');

  // Positive control: create, rename (`mv`), and delete (`rm`) in project root and a subdir
  // (simulating skill script output) still succeed.
  // Note: bare `/tmp` writes currently fail on macOS in `sandbox-runtime@0.0.83` because
  // `isSymlinkOutsideBoundary` rejects the bare `/tmp` symlink (pre-existing, outside this fix's
  // scope); keeping `allowWrite` unchanged avoids silently widening write scope here.
  const positive = await run(
    [
      'echo root1 > pos-root.txt && mv pos-root.txt pos-root-renamed.txt && test -f pos-root-renamed.txt && rm pos-root-renamed.txt && test ! -e pos-root-renamed.txt',
      'mkdir -p skill-out/nested && echo sub1 > skill-out/nested/a.txt && mv skill-out/nested/a.txt skill-out/nested/b.txt && test -f skill-out/nested/b.txt && rm skill-out/nested/b.txt && test ! -e skill-out/nested/b.txt',
      'echo POS_OK',
    ].join(' && '),
  );
  assert.equal(positive.exitCode, 0, `阳性对照失败：${positive.output}`);
  assert.match(positive.output, /POS_OK/, `阳性对照未完成：${positive.output}`);

  const ssh = await run('ls ~/.ssh 2>&1 | head -2');
  assert.match(ssh.output, /Operation not permitted|No such file/, `~/.ssh 没被 OS 层挡住：${ssh.output}`);

  const net = await run('curl -s -m 8 https://example.com -o /dev/null -w "%{http_code}" 2>&1 | tail -1');
  assert.ok(!/^2\d\d/m.test(net.output.trim()), `出网没被挡住：${net.output}`);
});

test('新建项目尚无 .nomi 且路径含符号链接（如 /var -> /private/var）时，OS 沙箱仍挡住建 .nomi 写入', async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('这台机器不是 macOS——sandbox-exec 不在，跳过而不是假装通过');
    return;
  }
  const outer = await projectDir(t);
  const realDir = path.join(outer, 'real');
  const symDir = path.join(outer, 'sym');
  await mkdir(realDir);
  await symlink(realDir, symDir);
  const policy = sandboxPolicyFor({ projectDir: symDir, settingsRoot: path.join(outer, '__settings__') });
  assert.equal(policy.allowWrite[0], realpathSync(symDir));
  assert.ok(policy.denyWrite.includes(path.join(realpathSync(symDir), '.nomi')));

  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
  const manager = SandboxManager as unknown as SandboxManagerLike;
  const sandbox = await openLaneSandbox(policy, { manager, localOperations });
  t.after(() => sandbox.close());
  assert.equal(sandbox.active, true, `沙箱没起来：${sandbox.inactive?.detail ?? ''}`);

  let output = '';
  const result = await sandbox.operations.exec(
    'mkdir .nomi && echo bad > .nomi/project.json',
    symDir,
    { onData: (chunk) => { output += chunk.toString('utf8'); }, timeout: 20_000 },
  );
  assert.notEqual(result.exitCode, 0, `新建项目绕过了沙箱：${output}`);
  await assert.rejects(() => readFile(path.join(realDir, '.nomi', 'project.json')), /ENOENT/);
});

/** 一张真的 8x8 PNG。 */
const REAL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGOoxwEYhpYEADfzX0Hh3xezAAAAAElFTkSuQmCC', 'base64');

async function readWith(t: TestContext, dir: string, readingModel?: () => { id: string; input: ('text' | 'image')[] }) {
  const tools = await createLaneCodingTools({
    projectDir: dir,
    sandbox: { active: true, operations: localOperations, close: async () => undefined },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
    ...(readingModel ? { readingModel } : {}),
  });
  const read = tools.find((tool) => tool.name === 'read')!;
  return (file: string) => read.execute('p1', { path: file } as never, new AbortController().signal);
}

test('read 读一张图，回来的是图，不是一串乱码字', async (t) => {
  const dir = await projectDir(t);
  await writeFile(path.join(dir, 'product.png'), REAL_PNG);
  const read = await readWith(t, dir);
  const result = await read('product.png');
  const picture = result.content.find((part) => part.type === 'image');
  assert.ok(picture && picture.type === 'image', JSON.stringify(result.content).slice(0, 200));
  assert.equal(picture.mimeType, 'image/png');
  assert.equal((result.details as { imageUnsupportedByModel?: string } | undefined)?.imageUnsupportedByModel, undefined);
});

test('read 读图：当前型号看不了图时照实记下，换回看得见的就不记', async (t) => {
  const dir = await projectDir(t);
  await writeFile(path.join(dir, 'product.png'), REAL_PNG);
  let current: { id: string; input: ('text' | 'image')[] } = { id: 'blind-model', input: ['text'] };
  const read = await readWith(t, dir, () => current);
  assert.deepEqual((await read('product.png')).details, { imageUnsupportedByModel: 'blind-model' });
  current = { id: 'seeing-model', input: ['text', 'image'] };
  assert.equal((await read('product.png')).details, undefined);
});

test('read 读图走同一道路径权限：项目外的图、指到项目外的链接都读不到', async (t) => {
  const dir = await projectDir(t);
  const outside = await projectDir(t);   // 另一个临时目录：对 `dir` 来说就是项目外
  await writeFile(path.join(outside, 'private.png'), REAL_PNG);
  await symlink(path.join(outside, 'private.png'), path.join(dir, 'link.png'));
  const read = await readWith(t, dir);
  await assert.rejects(() => read(path.join(outside, 'private.png')), /outside this project/);
  await assert.rejects(() => read('link.png'), /outside this project/);
});
