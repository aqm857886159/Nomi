// 阶段 5c · 技能索引在 lane 里的注入与自动触发（方案 §3.4）。
//
// 这一批断言钉的是三件事，每件都对应一个「不报错、只会静静变差」的失败：
//   ① 进系统提示词的**只有** name/description/location——正文进去了不会报错，
//      只会让用户每一轮为一个 30KB 的技能付一次钱；
//   ② 索引那段话叫模型用 **`read`** 去取正文——写成 `bash` 也不会报错，
//      只会让模型为了读一个 md 文件去申请一次命令执行审批；
//   ③ 解锁只看**被引用的**技能——按整个索引解锁也不会报错，
//      只会让 coding 组永远亮着，把按需装载退化成默认全亮（那要付 §6 量到的 20% 前缀）。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { composeLaneSystemPrompt } from '../../electron/agentLane/lanePromptSections.js';
import {
  createLaneSkillIndexSource,
  laneSkillRequiresCodingTools,
  laneSkillUnlockReason,
  loadPiSkillFormatter,
  renderLaneSkillSection,
  toPiSkills,
} from '../../electron/agentLane/laneSkillCatalog.mjs';
import { renderSelectedSkillPrompt } from '../../electron/agentLane/laneSkillPrompt.mjs';
import type { LaneSkillIndexEntry } from '../../electron/shared/agentLane/laneContracts.js';
import type { SkillRecord } from '../../electron/skills/skillStore.js';

function entry(overrides: Partial<LaneSkillIndexEntry> & { name: string }): LaneSkillIndexEntry {
  return {
    description: `${overrides.name} 的用途说明。`,
    location: `skill://${overrides.name}`,
    origin: 'user',
    packageOrigin: 'package',
    disableModelInvocation: false,
    requiresCodingTools: false,
    ...overrides,
  };
}

const SHUOHAO = entry({
  name: 'shuohao-storyboard',
  description: '把一段小说改写成说号风格的分镜表。',
  requiresCodingTools: true,
});
const PLAIN = entry({ name: 'tone-guide', description: '统一文稿语气。' });
const HIDDEN = entry({ name: 'internal-eval', description: '内部评测。', disableModelInvocation: true });

test('索引里只有 name/description/location——正文一个字都不进系统提示词', async () => {
  const section = renderLaneSkillSection(await loadPiSkillFormatter(), [SHUOHAO, PLAIN]);
  assert.match(section, /<available_skills>/);
  assert.match(section, /<name>shuohao-storyboard<\/name>/);
  assert.match(section, /<description>把一段小说改写成说号风格的分镜表。<\/description>/);
  assert.match(section, /<location>skill:\/\/shuohao-storyboard<\/location>/);
  // 正文的替身：没有任何一处 <body>/<content>，且整段短得不可能装得下一个技能。
  assert.doesNotMatch(section, /<body>|<content>/);
  assert.ok(section.length < 1200, `技能索引段 ${section.length} 字符——它应该是目录不是正文`);
});

test('索引那段话叫模型用 read 去取正文（lane 装了 pi 的 read，不必为读 md 走 bash 审批）', async () => {
  const section = renderLaneSkillSection(await loadPiSkillFormatter(), [SHUOHAO]);
  assert.match(section, /read tool/);
  assert.doesNotMatch(section, /Use bash to load/);
});

test('disable-model-invocation 的技能不进索引（它只能由 /skill chip 显式送）', async () => {
  const section = renderLaneSkillSection(await loadPiSkillFormatter(), [PLAIN, HIDDEN]);
  assert.match(section, /tone-guide/);
  assert.doesNotMatch(section, /internal-eval/);
});

test('没有技能 = 那一段整个不出现，不是一段空的 <available_skills>', async () => {
  assert.equal(renderLaneSkillSection(await loadPiSkillFormatter(), []), '');
});

test('映射到 pi 的 Skill 时使用逻辑位置、source 是发现来源，拒绝传入本机路径', () => {
  const [skill] = toPiSkills([SHUOHAO]);
  assert.equal(skill.filePath, 'skill://shuohao-storyboard');
  assert.equal(skill.baseDir, 'skill://shuohao-storyboard');
  assert.equal(skill.sourceInfo.path, skill.filePath);
  assert.equal(skill.sourceInfo.source, 'user');
  assert.equal(skill.sourceInfo.origin, 'package');
  assert.equal(skill.disableModelInvocation, false);
  assert.throws(
    () => toPiSkills([{ ...SHUOHAO, location: '/Users/nobody/skills/shuohao-storyboard/SKILL.md' as never }]),
    /logical skill:\/\/<id> handle/,
  );
});

test('要不要 coding 工具：盘上的 scripts/ 与 frontmatter 的 tools: 两条来源任一即真', () => {
  assert.equal(laneSkillRequiresCodingTools({ childDirectoryNames: ['scripts', 'references'] }), true);
  assert.equal(laneSkillRequiresCodingTools({ childDirectoryNames: ['BIN'] }), true, '大小写不该改变结论');
  assert.equal(laneSkillRequiresCodingTools({ frontmatterValues: { tools: 'coding' } }), true);
  assert.equal(laneSkillRequiresCodingTools({ frontmatterValues: { tools: ['bash', 'write'] } }), true);
  // 阴性：只有知识区、也没声明——它不该把 coding 组点亮。
  assert.equal(laneSkillRequiresCodingTools({
    childDirectoryNames: ['references', 'assets'], frontmatterValues: { tools: ['canvas'] },
  }), false);
  assert.equal(laneSkillRequiresCodingTools({}), false);
});

test('解锁只看被引用的技能——索引里躺着一个带脚本的技能不等于这次要跑脚本', () => {
  const index = [SHUOHAO, PLAIN];
  assert.equal(laneSkillUnlockReason(index, ['shuohao-storyboard']), 'skill-requires-scripts');
  assert.equal(laneSkillUnlockReason(index, ['SHUOHAO-STORYBOARD']), 'skill-requires-scripts');
  // 阳性对照的反面：同一个索引、同一批技能，只是这次引用的是那条不带脚本的——必须不解锁。
  // 没有这一条，一个「恒返回 skill-requires-scripts」的退化实现会全绿。
  assert.equal(laneSkillUnlockReason(index, ['tone-guide']), null);
  assert.equal(laneSkillUnlockReason(index, []), null);
});

test('系统提示词是 身份 → 技能，工具不在里面；空技能不留一段空白', async () => {
  const section = renderLaneSkillSection(await loadPiSkillFormatter(), [SHUOHAO]);
  const withSkills = composeLaneSystemPrompt('你是 Nomi。', section);
  const identityAt = withSkills.indexOf('你是 Nomi。');
  const skillsAt = withSkills.indexOf('<available_skills>');
  assert.ok(identityAt === 0 && identityAt < skillsAt, `顺序错了：${identityAt}/${skillsAt}`);

  const without = composeLaneSystemPrompt('你是 Nomi。', '');
  assert.doesNotMatch(without, /available_skills/);
  // 前缀是 prompt cache 的本体：没有技能时，这段必须和「从来没有过技能索引」逐字相同。
  assert.equal(without.includes('\n\n\n'), false, '空技能段留下了一段空白，前缀就抖了');
});

test('开场白与选中技能块只写逻辑位置 skill://<id>，绝不泄露账户名或本机路径（macOS + Windows + 带脚本 + 单文件）', async () => {
  const mkRecord = (overrides: Partial<SkillRecord> & Pick<SkillRecord, 'name' | 'directoryName' | 'filePath' | 'packageDir'>): SkillRecord => ({
    description: `${overrides.name} 说明`,
    content: '正文：参考 references/notes.md。',
    body: `---\nname: ${overrides.name}\ndescription: ${overrides.name} 说明\n---\n正文：参考 references/notes.md。`,
    manifest: null,
    origin: 'user',
    audience: 'internal',
    packageVersion: 'nomi-skill-v1',
    contentHash: `hash-${overrides.directoryName}`,
    requiresCodingTools: false,
    ...overrides,
  });
  const records: SkillRecord[] = [
    mkRecord({
      name: 'user-mac-skill',
      directoryName: 'user-mac-skill',
      filePath: '/Users/canary_alice/Library/Application Support/Nomi/skills/user-mac-skill/SKILL.md',
      packageDir: '/Users/canary_alice/Library/Application Support/Nomi/skills/user-mac-skill',
      origin: 'user',
    }),
    mkRecord({
      name: 'builtin-win-skill',
      directoryName: 'builtin-win-skill',
      filePath: 'C:\\Users\\canary_bob\\AppData\\Local\\Programs\\Nomi\\resources\\skills\\builtin-win-skill\\SKILL.md',
      packageDir: 'C:\\Users\\canary_bob\\AppData\\Local\\Programs\\Nomi\\resources\\skills\\builtin-win-skill',
      origin: 'builtin',
    }),
    mkRecord({
      name: 'script-skill',
      directoryName: 'script-skill',
      filePath: '/Users/canary_alice/Library/Application Support/Nomi/skills/script-skill/SKILL.md',
      packageDir: '/Users/canary_alice/Library/Application Support/Nomi/skills/script-skill',
      origin: 'user',
      requiresCodingTools: true,
    }),
    mkRecord({
      name: 'loose-skill',
      directoryName: 'loose-skill',
      filePath: '/Users/canary_alice/Library/Application Support/Nomi/skills/loose-skill.md',
      packageDir: '/Users/canary_alice/Library/Application Support/Nomi/skills',
      origin: 'user',
    }),
  ];

  const index = await createLaneSkillIndexSource(() => records).refresh();
  for (const dir of ['user-mac-skill', 'builtin-win-skill', 'script-skill', 'loose-skill']) {
    assert.match(index.promptSection, new RegExp(`<location>skill://${dir}</location>`));
  }
  for (const secret of ['canary_alice', 'canary_bob', '/Users/', 'C:\\Users\\', 'Application Support', 'AppData']) {
    assert.equal(index.promptSection.includes(secret), false, `开场白泄露了本机路径片段: ${secret}`);
  }
  assert.equal(laneSkillUnlockReason(index.entries, ['script-skill']), 'skill-requires-scripts');

  const selectedPrompt = renderSelectedSkillPrompt(records[0]!);
  assert.match(selectedPrompt, /location="skill:\/\/user-mac-skill"/);
  assert.match(selectedPrompt, /References are relative to skill:\/\/user-mac-skill\./);
  for (const secret of ['canary_alice', '/Users/', 'Application Support']) {
    assert.equal(selectedPrompt.includes(secret), false, `选中技能提示词泄露了本机路径片段: ${secret}`);
  }
});
