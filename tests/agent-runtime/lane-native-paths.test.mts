import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createLaneCodingTools, loadPiCodingToolFactories } from '../../electron/agentLane/laneCodingTools.mjs';

async function fixture(t: TestContext, linked = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'nomi-native-paths-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  const skill = path.join(root, 'settings', 'skills', 'demo');
  const outside = path.join(root, 'outside');
  for (const dir of [project, skill, outside]) await mkdir(dir, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), 'trusted package fixture');
  await writeFile(path.join(outside, 'secret.txt'), 'outside canary');
  const projectDir = linked ? path.join(root, 'external') : project;
  if (linked) await symlink(project, projectDir, 'junction');
  const tools = await createLaneCodingTools(Object.assign({
    projectDir,
    sandbox: { active: true, operations: { exec: async () => { throw new Error('bash not used'); } }, close: async () => undefined },
    bashTimeoutMs: 5_000, factories: await loadPiCodingToolFactories(),
  }, {
    trustedSkillRoots: [skill],
    trustedSkillLocations: { demo: path.join(skill, 'SKILL.md') },
  }));
  const run = async (name: string, args: unknown) => {
    const tool = tools.find((candidate) => candidate.name === name)!;
    return tool.execute('fixture', args as never, new AbortController().signal);
  };
  return { root, project, projectDir, skill, outside, run };
}

test('a linked project pins its target while internal data and escaping children stay protected', async t => {
  const { project, projectDir, outside, run } = await fixture(t, true);
  await run('write', { path: 'note.txt', content: 'pinned' });
  assert.match(JSON.stringify(await run('read', { path: 'note.txt' })), /pinned/);
  await assert.rejects(run('write', { path: '.nomi/state', content: 'bad' }), /saved by Nomi/);
  await symlink(outside, path.join(project, 'escape'), 'junction');
  await assert.rejects(run('write', { path: 'escape/secret.txt', content: 'bad' }), /outside this project/);
  await rename(projectDir, projectDir + '-old');
  await symlink(outside, projectDir, 'junction');
  await assert.rejects(run('read', { path: 'secret.txt' }));
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside canary');
});

test('installed Skill is readable, while write and edit remain project-only', async (t) => {
  const { project, skill, run } = await fixture(t);
  assert.match(JSON.stringify(await run('read', { path: path.join(skill, 'SKILL.md') })), /trusted package fixture/);
  await assert.rejects(run('write', { path: path.join(skill, 'SKILL.md'), content: 'changed' }));
  await assert.rejects(run('edit', { path: path.join(skill, 'SKILL.md'), oldText: 'trusted', newText: 'changed' }));
  await run('write', { path: path.join(project, 'nested', 'answer.txt'), content: 'project result' });
  assert.equal(await readFile(path.join(project, 'nested', 'answer.txt'), 'utf8'), 'project result');
});

test('project and Skill symlinks cannot read or write outside their respective roots', async (t) => {
  const { project, skill, outside, run } = await fixture(t);
  for (const dir of [project, skill]) {
    await symlink(outside, path.join(dir, 'escape'));
    await assert.rejects(run('read', { path: path.join(dir, 'escape', 'secret.txt') }));
    await assert.rejects(run('write', { path: path.join(dir, 'escape', 'new.txt'), content: 'escape' }));
  }
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'outside canary');
  await assert.rejects(readFile(path.join(outside, 'new.txt')), /ENOENT/);
});

test('Skill allowlist does not permit sibling packages, same prefixes or parent traversal', async (t) => {
  const { skill, run } = await fixture(t);
  const sibling = `${skill}-evil`;
  await mkdir(sibling);
  await writeFile(path.join(sibling, 'SKILL.md'), 'untrusted');
  await assert.rejects(run('read', { path: path.join(sibling, 'SKILL.md') }));
  await assert.rejects(run('read', { path: path.join(skill, '..', 'demo-evil', 'SKILL.md') }));
});

test('a trusted package root replaced by a symlink is rejected after assembly', async (t) => {
  const { skill, outside, run } = await fixture(t);
  await rename(skill, `${skill}-original`);
  await symlink(outside, skill);
  await assert.rejects(run('read', { path: path.join(skill, 'secret.txt') }));
});


test('native find rejects a glob that traverses above the permitted project', async (t) => {
  const { project, run } = await fixture(t);
  await assert.rejects(run('find', { path: project, pattern: '../outside/*.txt' }));
});

test('a dangling symlink cannot turn a permitted new file into an outside write', async (t) => {
  const { project, outside, run } = await fixture(t);
  const target = path.join(outside, 'not-created.txt');
  await symlink(target, path.join(project, 'dangling.txt'));
  await assert.rejects(run('write', { path: path.join(project, 'dangling.txt'), content: 'must not escape' }));
  await assert.rejects(readFile(target), /ENOENT/);
});

test('logical skill:// handles resolve safely for read while preserving write, traversal, symlink, and privacy guards', async (t) => {
  const { root, skill, outside, run } = await fixture(t);
  await mkdir(path.join(skill, 'references'), { recursive: true });
  await writeFile(path.join(skill, 'references', 'notes.md'), 'nested skill reference');
  await symlink(outside, path.join(skill, 'escape'));

  // Package skill and safe subpath are readable via skill:// handles.
  assert.match(JSON.stringify(await run('read', { path: 'skill://demo' })), /trusted package fixture/);
  assert.match(JSON.stringify(await run('read', { path: 'skill://demo/SKILL.md' })), /trusted package fixture/);
  assert.match(JSON.stringify(await run('read', { path: 'skill://demo/references/notes.md' })), /nested skill reference/);

  // Loose top-level skill (<stem>.md) is readable via skill://<stem> and rejects subpaths.
  const looseRoot = path.join(root, 'loose-skills');
  await mkdir(looseRoot, { recursive: true });
  await writeFile(path.join(looseRoot, 'loose.md'), 'trusted loose fixture');
  await writeFile(path.join(looseRoot, 'sibling.txt'), 'not a skill');
  const looseTools = await createLaneCodingTools({
    projectDir: path.join(root, 'project'),
    trustedSkillRoots: [looseRoot],
    trustedSkillLocations: { loose: path.join(looseRoot, 'loose.md') },
    sandbox: { active: true, operations: { exec: async () => { throw new Error('bash not used'); } }, close: async () => undefined },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
  });
  const looseRead = looseTools.find((candidate) => candidate.name === 'read')!;
  assert.match(JSON.stringify(await looseRead.execute('loose-ok', { path: 'skill://loose' } as never, new AbortController().signal)), /trusted loose fixture/);
  await assert.rejects(looseRead.execute('loose-sub', { path: 'skill://loose/sibling.txt' } as never, new AbortController().signal), /outside this project/);

  // Writes, edits, traversals, symlink escapes, unknown/prototype ids, and malformed schemes are rejected.
  await assert.rejects(run('write', { path: 'skill://demo', content: 'changed' }), /outside this project/);
  await assert.rejects(run('edit', { path: 'skill://demo', oldText: 'trusted', newText: 'changed' }), /outside this project/);
  for (const denied of [
    'skill://demo/../outside/secret.txt',
    'skill://demo/escape/secret.txt',
    'skill://../outside/secret.txt',
    'skill://unknown-skill',
    'skill://constructor',
    'skill://__proto__',
    'SKILL://demo',
    'skill:/demo',
    'skill://demo\\SKILL.md',
  ]) {
    await assert.rejects(run('read', { path: denied }), /outside this project/, `expected denial for ${denied}`);
  }

  // Missing subpath under a trusted skill fails without leaking host root path.
  await assert.rejects(
    run('read', { path: 'skill://demo/missing.md' }),
    (error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      return /ENOENT/.test(msg) && msg.includes('skill://demo/missing.md') && !msg.includes(root);
    },
  );

  // Replacing a pinned skill root with a symlink after assembly rejects skill:// reads too.
  await writeFile(path.join(outside, 'SKILL.md'), 'outside escaped skill');
  await rename(skill, `${skill}-original`);
  await symlink(outside, skill);
  await assert.rejects(run('read', { path: 'skill://demo' }), /outside this project/);
  await assert.rejects(run('read', { path: 'skill://demo/secret.txt' }), /outside this project/);
});

test('truncated bash output does not leak host temp file paths into model-visible results', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nomi-bash-trunc-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tools = await createLaneCodingTools({
    projectDir: root,
    sandbox: {
      active: true,
      operations: {
        exec: async (_command, _cwd, options) => {
          options.onData(Buffer.from(`${'line-of-output-0123456789\n'.repeat(3000)}`));
          return { exitCode: 0 };
        },
      },
      close: async () => undefined,
    },
    bashTimeoutMs: 5_000,
    factories: await loadPiCodingToolFactories(),
  });
  const bash = tools.find((candidate) => candidate.name === 'bash')!;
  const result = await bash.execute('trunc-call', { command: 'echo big' } as never, new AbortController().signal);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(tmpdir()), false, `truncated bash leaked tmpdir: ${serialized.slice(-300)}`);
  assert.doesNotMatch(serialized, /pi-bash-[0-9a-f]+\.log/);
});
