import { describe, expect, it, vi } from 'vitest'
import { collectFolderFiles, packageFromFolder, parseSkillDrop, type DirEntryLike } from './skillDropIntake'

/** 造一棵假的 FileSystemEntry 树。`readEntries` 刻意按 Chromium 的分批语义返回。 */
function dir(name: string, children: DirEntryLike[], batchSize = 100): DirEntryLike {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      let cursor = 0
      return {
        readEntries(ok: (entries: DirEntryLike[]) => void) {
          const batch = children.slice(cursor, cursor + batchSize)
          cursor += batch.length
          ok(batch)
        },
      }
    },
  }
}

function file(name: string, text: string): DirEntryLike {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file(ok: (f: File) => void) {
      ok({ name, size: text.length, text: () => Promise.resolve(text) } as unknown as File)
    },
  }
}

const SKILL_MD = ['---', 'name: dropped-skill', 'description: 拖进来的技能', '---', '', '# 正文'].join('\n')

describe('parseSkillDrop', () => {
  const drop = (...roots: DirEntryLike[]) => parseSkillDrop({
    items: roots.map(root => ({ kind: 'file', webkitGetAsEntry: () => root })),
  } as unknown as DataTransfer)
  const pack = (count: number) => dir('demo', [
    file('SKILL.md', SKILL_MD),
    ...Array.from({ length: count - 1 }, (_, index) => file('.' + index, 'ignored')),
  ])
  const refused = [{ ok: false, reason: 'tooBig' }]

  it('跨根、分页和普通文件共用 400 项，超限不能导入前半批', async () => {
    expect((await drop(pack(400))).map(result => result.ok)).toEqual([true])
    expect((await drop(pack(200), pack(200))).map(result => result.ok)).toEqual([true, true])
    expect(await drop(pack(200), pack(201))).toEqual(refused)
    const plain = file('no.txt', 'ignored')
    expect(await drop(pack(400), plain)).toEqual(refused)
  })

  it('顶层超过 400 项时不取第一个浏览器句柄', async () => {
    const webkitGetAsEntry = vi.fn(() => dir('empty', []))
    const items = Array.from({ length: 401 }, () => ({ kind: 'file', webkitGetAsEntry }))
    const parsed = await parseSkillDrop({ items } as unknown as DataTransfer)
    expect(webkitGetAsEntry).not.toHaveBeenCalled()
    expect(parsed).toEqual(refused)
  })

  it('总量未超时，缺正文与循环目录不影响后面的完整技能', async () => {
    const children: DirEntryLike[] = []
    const cycle = dir('loop', children)
    children.push(cycle)
    expect(await drop(dir('invalid', [file('note.md', 'text')]), cycle, pack(1))).toMatchObject([
      { ok: false, reason: 'noSkillMd' }, { ok: false, reason: 'tooBig' }, { ok: true },
    ])
  })
})

describe('collectFolderFiles', () => {
  it('保住子目录，二进制如实计入 skipped', async () => {
    const root = dir('audit-code', [
      file('SKILL.md', SKILL_MD),
      dir('references', [file('shots.md', '镜头清单')]),
      file('logo.png', 'binary'),
    ])
    const { files, skipped } = await collectFolderFiles(root)
    expect(files['SKILL.md']).toContain('# 正文')
    expect(files['references/shots.md']).toBe('镜头清单')
    expect(skipped).toEqual(['logo.png'])
  })

  // 与 zip 那条路径同一份判据（parseSkillImport.isImportableTextPath）：`scripts/x.md`
  // 此前能穿过渲染层、再被主进程整包拒掉，而 `scripts/x.sh` 只是被跳过——同一个目录两种结局。
  it('可执行区与 zip 路径同口径：跳过而不是让整包被拒', async () => {
    const root = dir('audit-code', [
      file('SKILL.md', SKILL_MD),
      dir('scripts', [file('run.md', '#!/bin/sh')]),
      dir('bin', [file('tool.txt', 'x')]),
    ])
    const { files, skipped } = await collectFolderFiles(root)
    expect(Object.keys(files)).toEqual(['SKILL.md'])
    expect(skipped.sort()).toEqual(['bin/tool.txt', 'scripts/run.md'])
  })

  it('忽略隐藏文件与 macOS 打包残留（不当作「跳过的内容」惊扰用户）', async () => {
    const root = dir('s', [file('SKILL.md', SKILL_MD), file('.DS_Store', 'x'), dir('__MACOSX', [file('a.md', 'x')])])
    const { files, skipped } = await collectFolderFiles(root)
    expect(Object.keys(files)).toEqual(['SKILL.md'])
    expect(skipped).toEqual([])
  })

  it('目录 reader 要读到空为止——只读一次会静默丢文件', async () => {
    // 101 个文件 + 每批最多 2 个：只读一次的实现只会拿到 2 个。
    const many = Array.from({ length: 101 }, (_, i) => file(`n${i}.md`, `body-${i}`))
    const root = dir('s', [file('SKILL.md', SKILL_MD), ...many], 2)
    const { files } = await collectFolderFiles(root)
    expect(Object.keys(files).length).toBeGreaterThan(50)
  })

  it('目录读到一半失败保留已取的正文和出错的目录名，不打开不收的文件', async () => {
    const blocked = file('bad.mov', 'binary')
    let opened = false
    blocked.file = () => { opened = true }
    const sub = dir('references', [])
    let page = 0
    sub.createReader = () => ({
      readEntries: (ok, fail) => page++ === 0 ? ok([file('shot.md', 'ok')]) : fail(new Error('gone')),
    })
    const { files, skipped } = await collectFolderFiles(dir('demo', [file('SKILL.md', SKILL_MD), sub, blocked]))
    expect(files).toEqual({ 'SKILL.md': SKILL_MD, 'references/shot.md': 'ok' })
    expect(skipped.sort()).toEqual(['bad.mov', 'references'])
    expect(opened).toBe(false)
  })

  it('超过深度上限的层不再往下走（防深层炸弹）', async () => {
    const deep = dir('a', [dir('b', [dir('c', [dir('d', [file('too-deep.md', 'x')])])])])
    const root = dir('s', [file('SKILL.md', SKILL_MD), deep])
    const { files } = await collectFolderFiles(root)
    expect(Object.keys(files)).not.toContain('a/b/c/d/too-deep.md')
  })
})

describe('packageFromFolder', () => {
  it('refuses the entire oversized skill even when its manifest came first', async () => {
    const entries = Array.from({ length: 399 }, (_, index) => file(index + '.md', 'text'))
    const root = dir('oversized', [file('SKILL.md', SKILL_MD), ...entries, file('last.md', 'text')])
    expect(await packageFromFolder(root)).toEqual({ ok: false, reason: 'tooBig' })
  })

  it('目录名取 frontmatter 的 name（与选文件那条路同口径）', async () => {
    const parsed = await packageFromFolder(dir('audit-code', [file('SKILL.md', SKILL_MD)]))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.payload.dirName).toBe('dropped-skill')
  })

  it('没有 frontmatter 时退回文件夹名', async () => {
    const parsed = await packageFromFolder(dir('audit-code', [file('SKILL.md', '# 只有正文')]))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.payload.dirName).toBe('audit-code')
  })

  it('没有 SKILL.md 就报 noSkillMd（而不是静默建一个空技能）', async () => {
    const parsed = await packageFromFolder(dir('legacy', [file('skill.json', '{"name":"legacy"}')]))
    expect(parsed).toEqual({ ok: false, reason: 'noSkillMd' })
  })

  it('空文件夹报 empty', async () => {
    const parsed = await packageFromFolder(dir('empty', []))
    expect(parsed).toEqual({ ok: false, reason: 'empty' })
  })
})
