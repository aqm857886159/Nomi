import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { canCreateSymlink } from '../testSupport/canCreateSymlink'
import { createLaneSkillIndexSource, discoverSkillRecords } from './laneSkillCatalog.mjs'
import * as skillPackage from '../skills/skillPackage'
import type { SkillDiscoveryRoot } from '../skills/skillStore'

const dirs: string[] = []
function tempRoot(prefix: string): string {
  const dir = makeTempDir(prefix)
  dirs.push(dir)
  return dir
}

async function writeSkill(
  root: string,
  name: string,
  opts: { description?: string; tools?: string; extraFile?: string } = {},
): Promise<string> {
  const dir = path.join(root, name)
  await fsp.mkdir(dir, { recursive: true })
  const lines = [
    '---',
    `name: ${name}`,
    `description: ${opts.description ?? `${name} description`}`,
    ...(opts.tools ? [`tools: ${opts.tools}`] : []),
    '---',
    `Body for ${name}.`,
  ]
  const filePath = path.join(dir, 'SKILL.md')
  await fsp.writeFile(filePath, lines.join('\n'), 'utf8')
  if (opts.extraFile) {
    await fsp.mkdir(path.join(dir, 'assets'), { recursive: true })
    await fsp.writeFile(path.join(dir, 'assets', 'note.txt'), opts.extraFile, 'utf8')
  }
  return filePath
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) cleanupTestTemp(dir)
})

describe('laneSkillCatalog 单槽目录树指纹记忆（反例覆盖新增/改 frontmatter/改子文件/软链）', () => {
  it('未改动目录时连续两次 refresh 零读文件、零同步遍历、直接复用上次索引对象', async () => {
    const builtinRoot = tempRoot('nomi-skill-builtin-')
    const userRoot = tempRoot('nomi-skill-user-')
    for (let i = 1; i <= 20; i += 1) {
      await writeSkill(builtinRoot, `builtin-skill-${String(i).padStart(2, '0')}`, { extraFile: `asset-${i}` })
    }
    await writeSkill(userRoot, 'user-alpha')
    const roots: SkillDiscoveryRoot[] = [
      { path: builtinRoot, origin: 'builtin' },
      { path: userRoot, origin: 'user' },
    ]
    const index = createLaneSkillIndexSource(async () => (await discoverSkillRecords(roots)).records, {
      loadFormatter: async () => ({
        formatSkillsForPrompt: (skills) => `<skills>${skills.map((s) => `${s.name}:${s.description}`).join('|')}</skills>`,
      }),
    })

    // 第 1 次冷扫建立单槽指纹记忆
    const first = await index.refresh()
    expect(first.entries).toHaveLength(21)

    // 统计第 2 次 & 第 3 次连续 refresh（模拟同一回合 laneHost:625 + laneHost:276）的 FS 调用
    const readFileSpy = vi.spyOn(fsp, 'readFile')
    const readFileSyncSpy = vi.spyOn(fs, 'readFileSync')
    const readdirSyncSpy = vi.spyOn(fs, 'readdirSync')
    const watchSpy = vi.spyOn(fs, 'watch')

    const second = await index.refresh()
    const third = await index.refresh()
    expect(second).toBe(first)
    expect(third).toBe(first)

    // 两次 refresh 合计：零正文读盘、零同步遍历、零 fs.watch 句柄
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(readFileSyncSpy).not.toHaveBeenCalled()
    expect(readdirSyncSpy).not.toHaveBeenCalled()
    expect(watchSpy).not.toHaveBeenCalled()
  })

  it('并发读同一份技能目录只投影一次，各自拿到数组，别的根仍读自己的包', async () => {
    const left = tempRoot('nomi-skill-flight-left-')
    const right = tempRoot('nomi-skill-flight-right-')
    await writeSkill(left, 'same', { description: 'left' })
    await writeSkill(right, 'same', { description: 'right' })
    const read = vi.spyOn(skillPackage, 'readSkillPackageFiles')
    const list = (root: string) => discoverSkillRecords([{ path: root, origin: 'user' }])
    const [first, second, other] = await Promise.all([list(left), list(left), list(right)])
    expect(first.records.map(r => r.description)).toEqual(['left'])
    expect(second).toEqual(first)
    expect(second.records).not.toBe(first.records)
    expect(second.diagnostics).not.toBe(first.diagnostics)
    expect(other.records.map(r => r.description)).toEqual(['right'])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('扫描中外部改包，不能把改之前的内容记到改之后的指纹下', async () => {
    const root = tempRoot('nomi-skill-race-')
    const file = await writeSkill(root, 'editable', { description: 'before' })
    const read = skillPackage.readSkillPackageFiles
    vi.spyOn(skillPackage, 'readSkillPackageFiles').mockImplementationOnce(record => {
      const files = read(record)
      fs.writeFileSync(file, files['SKILL.md'].replace('before', 'after edit'))
      return files
    })
    const roots: SkillDiscoveryRoot[] = [{ path: root, origin: 'user' }]
    await discoverSkillRecords(roots)
    const next = await discoverSkillRecords(roots)
    expect(next.records.map(r => r.description)).toEqual(['after edit'])
  })

  it('读包短暂失败不能缓存为缺失，未改盘也能重读', async () => {
    const root = tempRoot('nomi-skill-retry-')
    await writeSkill(root, 'retry')
    const roots: SkillDiscoveryRoot[] = [{ path: root, origin: 'user' }]
    vi.spyOn(skillPackage, 'readSkillPackageFiles').mockImplementationOnce(() => { throw new Error('busy') })
    const failed = await discoverSkillRecords(roots)
    expect(failed.diagnostics).toContainEqual(expect.objectContaining({ code: 'read_failed' }))
    expect((await discoverSkillRecords(roots)).records.map(r => r.name)).toEqual(['retry'])
  })

  it('反例 1：两次发送之间在用户目录新增技能包或散装 .md，第二次 refresh 必须立刻看到', async () => {
    const builtinRoot = tempRoot('nomi-skill-add-builtin-')
    const userRoot = tempRoot('nomi-skill-add-user-')
    await writeSkill(builtinRoot, 'base-skill')
    const roots: SkillDiscoveryRoot[] = [
      { path: builtinRoot, origin: 'builtin' },
      { path: userRoot, origin: 'user' },
    ]
    const index = createLaneSkillIndexSource(async () => (await discoverSkillRecords(roots)).records, {
      loadFormatter: async () => ({
        formatSkillsForPrompt: (skills) => skills.map((s) => s.name).sort().join(','),
      }),
    })

    await index.refresh()
    expect(index.current().entries.map((e) => e.name)).toEqual(['base-skill'])

    // 两次发送之间新增一个包技能 + 一个散装根 .md 技能
    await writeSkill(userRoot, 'newly-added-pack', { description: 'Fresh pack skill' })
    await fsp.writeFile(
      path.join(userRoot, 'loose-tip.md'),
      '---\nname: loose-tip\ndescription: Loose skill file\n---\nLoose body.',
      'utf8',
    )

    await index.refresh()
    expect(index.current().entries.map((e) => e.name).sort()).toEqual(['base-skill', 'loose-tip', 'newly-added-pack'])
    expect(index.current().promptSection).toContain('newly-added-pack')
    expect(index.current().promptSection).toContain('loose-tip')
  })

  it('反例 2：两次发送之间修改已有技能 SKILL.md 的 frontmatter，第二次 refresh 必须看到新描述与新 tools', async () => {
    const userRoot = tempRoot('nomi-skill-edit-user-')
    await writeSkill(userRoot, 'editable-skill', { description: 'Old description' })
    const roots: SkillDiscoveryRoot[] = [{ path: userRoot, origin: 'user' }]
    const index = createLaneSkillIndexSource(async () => (await discoverSkillRecords(roots)).records, {
      loadFormatter: async () => ({
        formatSkillsForPrompt: (skills) => skills.map((s) => `${s.name}:${s.description}`).join('|'),
      }),
    })

    await index.refresh()
    expect(index.current().entries[0]?.description).toBe('Old description')
    expect(index.current().entries[0]?.requiresCodingTools).toBe(false)

    // 修改已有技能的 SKILL.md frontmatter（不增删任何目录项）
    await writeSkill(userRoot, 'editable-skill', { description: 'Updated frontmatter description', tools: 'coding' })

    await index.refresh()
    expect(index.current().entries[0]?.description).toBe('Updated frontmatter description')
    expect(index.current().entries[0]?.requiresCodingTools).toBe(true)
    expect(index.current().promptSection).toContain('Updated frontmatter description')
  })

  async function checkReplacedSkill(linkType: 'dir' | 'junction') {
    const userRoot = tempRoot('nomi-skill-rm-user-')
    const outside = tempRoot('nomi-skill-outside-')
    await writeSkill(userRoot, 'victim-skill')
    await writeSkill(outside, 'outside-skill')
    const roots: SkillDiscoveryRoot[] = [{ path: userRoot, origin: 'user' }]

    const first = await discoverSkillRecords(roots)
    expect(first.records.map((r) => r.name)).toEqual(['victim-skill'])

    const victim = path.join(userRoot, 'victim-skill')
    await fsp.rm(victim, { recursive: true, force: true })
    await fsp.symlink(path.join(outside, 'outside-skill'), victim, linkType)
    expect((await fsp.lstat(victim)).isSymbolicLink()).toBe(true)

    const second = await discoverSkillRecords(roots)
    expect(second.records).toEqual([])
    expect(second.diagnostics.some((d) => d.code === 'symlink')).toBe(true)
  }

  it.runIf(process.platform !== 'win32' || canCreateSymlink('dir'))(
    '反例 3：技能被替换成目录符号链接，第二次 refresh 必须立刻失效并踢出',
    () => checkReplacedSkill('dir'),
  )
  if (process.platform === 'win32') {
    // 普通 Windows 账号也能创建 junction。仍要经过真实目录替换和相同的 lstat 拒绝路径。
    it('反例 3：技能被替换成 Windows 目录联接，第二次 refresh 必须立刻失效并踢出',
      () => checkReplacedSkill('junction'))
  }

  it('反例 4：修改技能包内子文件（assets/note.txt），指纹立刻变化并重算 contentHash', async () => {
    const userRoot = tempRoot('nomi-skill-nested-user-')
    await writeSkill(userRoot, 'nested-skill', { extraFile: 'version-1' })
    const roots: SkillDiscoveryRoot[] = [{ path: userRoot, origin: 'user' }]

    const first = await discoverSkillRecords(roots)
    expect(first.records).toHaveLength(1)
    const firstHash = first.records[0]?.contentHash

    await fsp.writeFile(path.join(userRoot, 'nested-skill', 'assets', 'note.txt'), 'version-2-changed', 'utf8')

    const second = await discoverSkillRecords(roots)
    expect(second.records).toHaveLength(1)
    expect(second.records[0]?.contentHash).not.toBe(firstHash)
  })
})
