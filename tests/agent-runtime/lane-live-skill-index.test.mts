// 一条 lane 的技能索引是**活的**：会话中途导入的技能，下一个回合就在索引里、也读得到。
//
// 这一批断言钉的是三件「不报错、只会让用户以为坏了」的失败：
//   ① 索引停在开 lane 那一刻——用户刚导入的技能，模型说它不存在，要关掉项目重开（用户原话）；
//   ② 索引更新了、可信读根没跟上——提示词里写着那条技能的路径，模型 `read` 它却被判越界，
//      于是模型看得见却读不到，症状比①更难懂；
//   ③ 回合内改口——同一个回合里两次模型请求看到不同的技能集/语言，模型自相矛盾。
// 对偶的那一条同样要钉：**没变就不许重算**，否则每个回合都要付一次 pi 的 ESM 渲染。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createLaneSkillIndexSource, laneSkillUnlockReason } from '../../electron/agentLane/laneSkillCatalog.mjs';
import { createLaneCodingPaths } from '../../electron/agentLane/laneCodingPaths.mjs';
import { createLaneCodingTools, loadPiCodingToolFactories } from '../../electron/agentLane/laneCodingTools.mjs';
import { openLaneNativeDesktop } from '../../electron/agentLane/laneNativeDesktop.mjs';
import { createLocalBashOperations } from '@earendil-works/pi-coding-agent';
import { createLaneFixture } from './laneFixture.mjs';
import type { SkillRecord } from '../../electron/skills/skillStore.js';

async function landSkill(root: string, name: string, extra: { scripts?: boolean; body?: string } = {}): Promise<SkillRecord> {
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  if (extra.scripts) await mkdir(path.join(dir, 'scripts'), { recursive: true });
  const body = extra.body ?? `---\nname: ${name}\ndescription: ${name} 的用途说明。\n---\n正文。`;
  const filePath = path.join(dir, 'SKILL.md');
  await writeFile(filePath, body);
  return { name, directoryName: name, filePath, packageDir: dir, description: `${name} 的用途说明。`, body, content: '正文。',
    manifest: null, origin: 'user', audience: 'internal', packageVersion: 'nomi-skill-v1',
    contentHash: `hash-${name}-${body.length}`, requiresCodingTools: extra.scripts === true };
}

async function skillsRoot(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'nomi-live-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('索引源：refresh 才换代，current() 在回合内不动；记录集没变就连渲染都不重跑', async (t) => {
  const root = await skillsRoot(t);
  const first = await landSkill(root, 'tone-guide');
  let records: SkillRecord[] = [first];
  let rendered = 0;
  const source = createLaneSkillIndexSource(() => records, {
    loadFormatter: async () => ({
      formatSkillsForPrompt: (skills) => { rendered += 1; return `<available_skills>${skills.map((s) => s.name).join(',')}</available_skills>`; },
    }),
  });

  assert.deepEqual(source.current().entries, [], 'refresh 之前是空的：开 lane 那一刻还没扫过盘');
  await source.refresh();
  assert.deepEqual(source.current().entries.map((entry) => entry.name), ['tone-guide']);
  assert.match(source.current().promptSection, /tone-guide/);
  assert.equal(rendered, 1);

  // 用户在会话中途导入第二个技能。**在下一次 refresh 之前，这个回合看到的还是旧的那一份。**
  records = [first, await landSkill(root, 'shuohao-storyboard')];
  assert.equal(source.current().entries.length, 1, '回合内不许改口');
  const before = source.current();
  await source.refresh();
  assert.deepEqual(source.current().entries.map((entry) => entry.name).sort(), ['shuohao-storyboard', 'tone-guide']);
  assert.notEqual(source.current(), before, '换代了就该是另一份');
  assert.equal(rendered, 2);

  // 没变的那一次：同一份对象原样回来，pi 的渲染一次都没多跑。
  const steady = source.current();
  await source.refresh();
  await source.refresh();
  assert.equal(source.current(), steady, '记录集没变就不该重算');
  assert.equal(rendered, 2);

  // 技能正文改了（contentHash 变）→ 必须重算：description 与「要不要 coding 工具」都可能跟着变。
  records = [{ ...records[0]!, contentHash: 'hash-tone-guide-changed' }, records[1]!];
  await source.refresh();
  assert.equal(rendered, 3);
});

test('索引源：第一个技能是半路导入的，渲染器那时才加载；扫描与校验之间被删掉的技能只是不在索引里', async (t) => {
  const root = await skillsRoot(t);
  let records: SkillRecord[] = [];
  let loaded = 0;
  const source = createLaneSkillIndexSource(() => records, {
    loadFormatter: async () => { loaded += 1; return { formatSkillsForPrompt: (skills) => skills.map((s) => s.name).join(',') }; },
  });
  await source.refresh();
  assert.equal(source.current().promptSection, '');
  assert.equal(loaded, 0, '一条没有技能的 lane 不该为了拿一个空串付一次 ESM 解析');

  records = [await landSkill(root, 'late-import')];
  await source.refresh();
  assert.equal(loaded, 1, '第一个技能半路进来时才加载渲染器');
  assert.equal(source.current().promptSection, 'late-import');

  // 索引是记录集的纯投影：来源给什么就是什么（「扫描与校验之间被删掉」那一条现在由目录层 / pi 的
  // read_failed 诊断兜住——见 skill-catalog-migration.test.mts S37）。
  records = [records[0]!];
  await source.refresh();
  assert.deepEqual(source.current().entries.map((entry) => entry.name), ['late-import']);
});

test('可信读根跟着索引源走：根变了，pin 过的那份不许留着', async (t) => {
  const root = await skillsRoot(t);
  const project = await mkdtemp(path.join(tmpdir(), 'nomi-live-project-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await landSkill(root, 'alpha');
  await landSkill(root, 'beta');
  let roots: readonly string[] = [path.join(root, 'alpha')];
  const paths = await createLaneCodingPaths(project, () => roots);

  await paths.readSkill(path.join(root, 'alpha', 'SKILL.md'));
  await assert.rejects(paths.readSkill(path.join(root, 'beta', 'SKILL.md')), /outside this project/);
  roots = [path.join(root, 'alpha'), path.join(root, 'beta')];
  await paths.readSkill(path.join(root, 'beta', 'SKILL.md'));
  // 写仍然只许在项目里，可信技能包是只读的——把根变活不许顺手放宽这条。
  await assert.rejects(paths.write(path.join(root, 'beta', 'SKILL.md')), /outside this project/);
  // 根消失了（用户删了技能）：它退出名单，而不是让之后每一次 read 都炸。
  await rm(path.join(root, 'beta'), { recursive: true, force: true });
  roots = [path.join(root, 'alpha')];
  await assert.rejects(paths.readSkill(path.join(root, 'beta', 'SKILL.md')), /outside this project/);
  await paths.readSkill(path.join(root, 'alpha', 'SKILL.md'));
});

test('根的集合是活的，但已经认下的那个根不许被重新解析成别处', async (t) => {
  const root = await skillsRoot(t);
  const project = await mkdtemp(path.join(tmpdir(), 'nomi-live-project-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const outside = await mkdtemp(path.join(tmpdir(), 'nomi-live-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'secret.txt'), '不该被读到');
  await landSkill(root, 'alpha');
  const alpha = path.join(root, 'alpha');
  const paths = await createLaneCodingPaths(project, () => [alpha]);
  await paths.readSkill(path.join(alpha, 'SKILL.md'));

  // 把一个**已经认下的**技能根换成指向别处的软链。集合没变，所以它不该被重新 canonicalize——
  // 否则「把根变活」就顺手把它变成了一块可以被换掉的可读区。
  await rm(alpha, { recursive: true, force: true });
  await symlink(outside, alpha);
  await assert.rejects(paths.readSkill(path.join(alpha, 'secret.txt')), /outside this project/);

  // 而**新**出现的根仍然进得来——且它自己就是软链时当场拒，不靠上游记得校验。
  const evil = path.join(root, 'evil');
  await symlink(outside, evil);
  await assert.rejects(createLaneCodingPaths(project, [evil]), /must not be symbolic links/);
});

test('原生装配：技能给函数时，会话中途导入的技能下一个回合既进索引也读得到', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const settingsRoot = await mkdtemp(path.join(tmpdir(), 'nomi-live-settings-'));
  t.after(() => rm(settingsRoot, { recursive: true, force: true }));
  const root = path.join(settingsRoot, 'skills');
  await mkdir(root, { recursive: true });
  let records: SkillRecord[] = [];
  const desktop = await openLaneNativeDesktop({ projectDir: fixture.projectDir, settingsRoot, skills: () => records });
  t.after(() => desktop.close());
  assert.deepEqual(desktop.skillIndex.current().entries, []);

  const read = desktop.tools.find((tool) => tool.name === 'read')!;
  const imported = await landSkill(root, 'mid-session');
  // 落盘了，但这条 lane 还没跨过回合边界：索引与可信根都还是上一份。
  assert.deepEqual(desktop.skillIndex.current().entries, []);
  await assert.rejects(read.execute('too-early', { path: imported.filePath } as never), /outside this project/);

  records = [imported];
  await desktop.skillIndex.refresh();
  assert.deepEqual(desktop.skillIndex.current().entries.map((entry) => entry.name), ['mid-session']);
  assert.match(desktop.skillIndex.current().promptSection, /mid-session/);
  const content = await read.execute('after-refresh', { path: imported.filePath } as never);
  assert.match(JSON.stringify(content), /正文/, '看得见就必须读得到：索引与可信根同源');
  const logicalContent = await read.execute('after-refresh-logical', { path: 'skill://mid-session' } as never);
  assert.match(JSON.stringify(logicalContent), /正文/, '逻辑技能句柄 skill://mid-session 与可信根同源');
});

test('内置、用户自装、带脚本三种技能：开场白只含逻辑位置，按该位置读正文与脚本并解锁 coding 均正常', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const settingsRoot = await mkdtemp(path.join(tmpdir(), 'nomi-live-three-kinds-'));
  t.after(() => rm(settingsRoot, { recursive: true, force: true }));
  const builtinRoot = path.join(settingsRoot, 'builtin-skills');
  const userRoot = path.join(settingsRoot, 'skills');
  await mkdir(builtinRoot, { recursive: true });
  await mkdir(userRoot, { recursive: true });

  const builtinSkill = { ...(await landSkill(builtinRoot, 'builtin-guide', { body: '---\nname: builtin-guide\ndescription: 内置技能\n---\n内置正文' })), origin: 'builtin' as const };
  const userSkill = await landSkill(userRoot, 'user-guide', { body: '---\nname: user-guide\ndescription: 用户技能\n---\n用户正文' });
  const scriptSkill = await landSkill(userRoot, 'scripted-guide', { scripts: true, body: '---\nname: scripted-guide\ndescription: 带脚本技能\n---\n见 scripts/helper.mjs' });
  await writeFile(path.join(scriptSkill.packageDir, 'scripts', 'helper.mjs'), 'console.log("helper-ok");\n');

  const desktop = await openLaneNativeDesktop({
    projectDir: fixture.projectDir,
    settingsRoot,
    skills: () => [builtinSkill, userSkill, scriptSkill],
  });
  t.after(() => desktop.close());

  const { promptSection, entries } = desktop.skillIndex.current();
  assert.equal(promptSection.includes(settingsRoot), false, '开场白绝不含宿主路径');
  const read = desktop.tools.find((tool) => tool.name === 'read')!;
  for (const [id, expected] of [
    ['builtin-guide', '内置正文'],
    ['user-guide', '用户正文'],
    ['scripted-guide', '见 scripts/helper.mjs'],
  ] as const) {
    assert.match(promptSection, new RegExp(`<location>skill://${id}</location>`));
    const out = JSON.stringify(await read.execute(`read-${id}`, { path: `skill://${id}` } as never));
    assert.match(out, new RegExp(expected));
    assert.equal(out.includes(settingsRoot), false, `read(${id}) 结果不含宿主路径`);
  }
  const scriptOut = JSON.stringify(await read.execute('read-script', { path: 'skill://scripted-guide/scripts/helper.mjs' } as never));
  assert.match(scriptOut, /helper-ok/);
  assert.equal(scriptOut.includes(settingsRoot), false, '读技能子脚本不含宿主路径');
  assert.equal(laneSkillUnlockReason(entries, ['scripted-guide']), 'skill-requires-scripts');
});

test('带脚本技能（路径含 Application Support 空格）在 bash 里按 skill:// 跑得动：未引号/单引号/双引号全对，输出与报错不漏真路径', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'nomi-live-script-run-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const projectDir = path.join(base, 'project');
  const outsideDir = path.join(base, 'outside');
  const skillsDir = path.join(base, 'Application Support', 'Nomi', 'skills');
  await mkdir(projectDir, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  await mkdir(skillsDir, { recursive: true });

  const skill = await landSkill(skillsDir, 'scripted-space', {
    scripts: true,
    body: '---\nname: scripted-space\ndescription: 带脚本技能\n---\n执行 scripts/helper.mjs 与 bin/run.mjs。',
  });
  await mkdir(path.join(skill.packageDir, 'bin'), { recursive: true });
  await writeFile(
    path.join(skill.packageDir, 'scripts', 'helper.mjs'),
    'console.log("HELPER_OK:" + process.argv.slice(2).join(",") + "|ARGV1=" + process.argv[1] + "|URL=" + import.meta.url);\n',
  );
  await writeFile(
    path.join(skill.packageDir, 'bin', 'run.mjs'),
    'console.log("BIN_OK:" + process.argv.slice(2).join(","));\n',
  );
  await writeFile(
    path.join(skill.packageDir, 'scripts', 'boom.mjs'),
    'throw new Error("boom at " + process.argv[1]);\n',
  );
  await writeFile(path.join(outsideDir, 'evil.mjs'), 'console.log("ESCAPED");\n');
  await symlink(path.join(outsideDir, 'evil.mjs'), path.join(skill.packageDir, 'scripts', 'escape.mjs'));

  const source = createLaneSkillIndexSource(() => [skill]);
  await source.refresh();
  const promptSection = source.current().promptSection;
  assert.match(promptSection, /<location>skill:\/\/scripted-space<\/location>/);
  assert.equal(promptSection.includes('Application Support'), false);

  const localOps = createLocalBashOperations();
  const tools = await createLaneCodingTools({
    projectDir,
    trustedSkillRoots: () => source.current().trustedSkillRoots,
    trustedSkillLocations: () => source.current().skillLocations,
    sandbox: {
      active: true,
      operations: {
        exec: (command, cwd, options) => localOps.exec(command, cwd, {
          ...options,
          ...(options.timeout === undefined ? {} : { timeout: options.timeout / 1_000 }),
        }),
      },
      close: async () => undefined,
    },
    bashTimeoutMs: 10_000,
    factories: await loadPiCodingToolFactories(),
  });
  const bash = tools.find((tool) => tool.name === 'bash')!;
  const signal = new AbortController().signal;

  // 1) 未加引号 / 单引号 / 双引号，三种都真跑通且输出把真路径换回 skill://scripted-space
  for (const [label, command] of [
    ['unquoted', 'node skill://scripted-space/scripts/helper.mjs unquoted'],
    ['single', "node 'skill://scripted-space/scripts/helper.mjs' single"],
    ['double', 'node "skill://scripted-space/scripts/helper.mjs" double'],
  ] as const) {
    const partials: string[] = [];
    const res = await bash.execute(`run-${label}`, { command } as never, signal, (partial) => {
      partials.push(JSON.stringify(partial));
    });
    const text = JSON.stringify(res);
    assert.match(text, new RegExp(`HELPER_OK:${label}`), `${label} 没跑通：${text}`);
    assert.match(text, /ARGV1=skill:\/\/scripted-space\/scripts\/helper\.mjs/, `${label} argv[1] 未换回逻辑位置：${text}`);
    assert.match(text, /URL=skill:\/\/scripted-space\/scripts\/helper\.mjs/, `${label} import.meta.url 未换回逻辑位置：${text}`);
    assert.equal(text.includes('Application Support'), false, `${label} 输出泄漏宿主路径：${text}`);
    assert.equal(text.includes('Application%20Support'), false, `${label} 输出泄漏 file:// 编码宿主路径：${text}`);
    for (const chunk of partials) {
      assert.equal(chunk.includes('Application Support'), false, `${label} 流式输出泄漏宿主路径：${chunk}`);
      assert.equal(chunk.includes('Application%20Support'), false, `${label} 流式输出泄漏 file:// 路径：${chunk}`);
    }
  }

  // 2) bin/ 与 --flag=skill:// 形式同样可用
  const binRes = JSON.stringify(await bash.execute(
    'run-bin',
    { command: 'node skill://scripted-space/bin/run.mjs --ref=skill://scripted-space/scripts/helper.mjs' } as never,
    signal,
  ));
  assert.match(binRes, /BIN_OK:--ref=skill:\/\/scripted-space\/scripts\/helper\.mjs/);
  assert.equal(binRes.includes('Application Support'), false);

  // 3) 脚本抛错（含 ESM stack trace 里的 file:///...Application%20Support/...）同样把真路径换回 skill://
  await assert.rejects(
    async () => {
      const res = await bash.execute('run-boom', { command: 'node skill://scripted-space/scripts/boom.mjs' } as never, signal);
      const serialized = JSON.stringify(res);
      if (serialized.includes('boom at')) throw new Error(serialized);
    },
    (error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      return msg.includes('boom at skill://scripted-space/scripts/boom.mjs')
        && !msg.includes('Application Support')
        && !msg.includes('Application%20Support');
    },
  );

  // 4) 不在 skillLocations 表里的、越界 `..` 的、软链逃逸的一律拒绝，不会起进程
  for (const denied of [
    'node skill://not-installed/scripts/helper.mjs',
    "node 'skill://not-installed/scripts/helper.mjs'",
    'node "skill://scripted-space/../../outside/evil.mjs"',
    'node skill://scripted-space/scripts/escape.mjs',
  ]) {
    await assert.rejects(bash.execute('denied', { command: denied } as never, signal), /outside this project/, `应当拒绝：${denied}`);
  }
});
