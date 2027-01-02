import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { dirOfMetaUrl } from './lib/repoPaths.mjs'
import { validateClipScreen } from './marketing/library/clip-screen.mjs'
import { validateWorksDirectory } from './check-site-works.mjs'

function withTempWorks(docs, fn) {
  const dir = makeTempDir('site-works')
  try {
    for (const [name, content] of Object.entries(docs)) {
      fs.writeFileSync(path.join(dir, name), JSON.stringify(content, null, 2), 'utf8')
    }
    return fn(dir)
  } finally {
    cleanupTestTemp(dir)
  }
}

const BASE_SEARCHED = [
  { platform: 'bilibili', query: 'HappyWan', date: '2026-12-12' },
  { platform: 'youtube', query: 'HappyWan', date: '2026-12-12' },
  { platform: 'x', query: 'HappyWan', date: '2026-12-12' },
]

test('旧案反例 1：别家 AI 创作平台宣传片（TapNow）被门岗拦下', () => {
  withTempWorks(
    {
      'happywan.json': {
        slug: 'happywan',
        sameModelAs: null,
        collection: null,
        searched: BASE_SEARCHED,
        works: [
          {
            platform: 'youtube',
            url: 'https://www.youtube.com/watch?v=4LukTgK-Bdo',
            author: 'TapNow',
            authorIsMaker: false,
            readBack: 'HappyWan Prime Launches on TapNow',
            usesModelEvidence: 'HappyWan Prime Launches on TapNow',
            publishedAt: '2026-12-07',
            checkedAt: '2026-12-12',
            metrics: { views: 539945, likes: 26 },
          },
        ],
      },
    },
    (worksDir) => {
      const { errors } = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['happywan']),
      })
      assert.ok(
        errors.some((e) => e.includes('TapNow') && e.includes('排除名单')),
        `expected TapNow exclusion error, got: ${errors.join('; ')}`,
      )
    },
  )
})

test('旧案反例 2：直链策展方 CDN / r2.dev mp4 媒体文件被门岗拦下', () => {
  withTempWorks(
    {
      'happywan.json': {
        slug: 'happywan',
        sameModelAs: null,
        collection: null,
        searched: BASE_SEARCHED,
        works: [
          {
            platform: 'x',
            url: 'https://x.com/srikanthbellary/status/2130266941784739991',
            author: 'Srikanth Bellary (@srikanthbellary)',
            authorIsMaker: false,
            readBack: 'Every frame generated with HappyWan',
            usesModelEvidence: 'Every frame generated with HappyWan',
            publishedAt: '2026-12-08',
            checkedAt: '2026-12-12',
            metrics: { likes: 2753 },
            coverUrl: 'https://pub-example.r2.dev/cases/happywan-01.mp4',
          },
        ],
      },
    },
    (worksDir) => {
      const { errors } = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['happywan']),
      })
      assert.ok(
        errors.some((e) => e.includes('媒体文件地址')),
        `expected direct media URL error, got: ${errors.join('; ')}`,
      )
    },
  )
})

test('正例：规范原帖 + 合集 via + 白名单许可证固定 40 位提交号 jsDelivr 仓库媒体均通过不误伤', () => {
  withTempWorks(
    {
      'happywan.json': {
        slug: 'happywan',
        sameModelAs: null,
        collection: {
          name: 'EvoLink HappyWan 案例合集',
          url: 'https://github.com/EvoLinkAI/awesome-happywan-video-use-cases',
          count: 101,
          license: 'NOASSERTION',
        },
        searched: BASE_SEARCHED,
        works: [
          {
            platform: 'bilibili',
            url: 'https://www.bilibili.com/video/BV1ErCFz4EEN',
            author: 'ByeByeBlueBerry',
            authorIsMaker: false,
            readBack: '假如印度翻拍《来自星星的你》【AI MV大赛】',
            usesModelEvidence: '本视频制作使用阿里巴巴新一代视频大模型HappyWan。',
            publishedAt: '2026-12-08',
            checkedAt: '2026-12-12',
            metrics: { views: 376916, likes: 14316 },
          },
          {
            platform: 'x',
            url: 'https://x.com/srikanthbellary/status/2130266941784739991',
            author: 'Srikanth Bellary (@srikanthbellary)',
            authorIsMaker: false,
            readBack: 'Every frame generated with HappyWan',
            usesModelEvidence: 'Every frame generated with HappyWan',
            publishedAt: '2026-12-08',
            checkedAt: '2026-12-12',
            metrics: { likes: 2753 },
            via: {
              // 排除名单只看原帖作者，不误伤 via 策展方名字
              name: 'OpenArt Community Curated List',
              url: 'https://github.com/EvoLinkAI/awesome-happywan-video-use-cases',
            },
          },
          {
            platform: 'github',
            url: 'https://github.com/creator-org/happywan-open-demo',
            author: 'creator-org',
            authorIsMaker: false,
            readBack: 'Open-source HappyWan workflow demo clip',
            usesModelEvidence: 'README: generated with HappyWan',
            publishedAt: '2026-12-09',
            checkedAt: '2026-12-12',
            metrics: { stars: 128 },
            license: 'MIT',
            media: {
              url: 'https://cdn.jsdelivr.net/gh/creator-org/happywan-open-demo@0123456789abcdef0123456789abcdef01234567/demo/clip.mp4',
              license: 'MIT',
              type: 'video',
            },
          },
        ],
      },
      'happywan-prime.json': {
        slug: 'happywan-prime',
        sameModelAs: 'happywan',
        collection: null,
        searched: [],
        works: [],
      },
    },
    (worksDir) => {
      const { errors, fileCount, workCount } = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['happywan', 'happywan-prime']),
      })
      assert.deepEqual(errors, [])
      assert.equal(fileCount, 2)
      assert.equal(workCount, 3)
    },
  )
})

test('排除名单只对作者本人生效：独立创作者评测 Higgsfield Soul 2 或 FLUX.1 Krea 的原标题不被误伤', () => {
  withTempWorks(
    {
      'soul-2.json': {
        slug: 'soul-2',
        sameModelAs: null,
        collection: null,
        searched: BASE_SEARCHED,
        works: [
          {
            platform: 'youtube',
            url: 'https://www.youtube.com/watch?v=bRGu8dMgAjA',
            author: 'Mira AI',
            authorIsMaker: false,
            readBack: 'Create Ultra Realistic AI Images with Higgsfield Soul 2',
            usesModelEvidence: 'Create Ultra Realistic AI Images with Higgsfield Soul 2',
            publishedAt: '2026-11-18',
            checkedAt: '2026-12-12',
            metrics: { views: 59194, likes: 1420 },
          },
        ],
      },
    },
    (worksDir) => {
      const { errors, workCount } = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['soul-2']),
      })
      assert.deepEqual(errors, [])
      assert.equal(workCount, 1)
    },
  )
})

test('sameModelAs 仅归属映射文件（如 nano-banana-2-1-ext -> nano-banana-2-1）通过校验，链式或未知母模型判红', () => {
  withTempWorks(
    {
      'nano-banana-2-1-ext.json': {
        slug: 'nano-banana-2-1-ext',
        sameModelAs: 'nano-banana-2-1',
      },
    },
    (worksDir) => {
      const ok = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['nano-banana-2-1', 'nano-banana-2-1-ext']),
      })
      assert.deepEqual(ok.errors, [])

      const badUnknownParent = validateWorksDirectory({
        worksDir,
        eligibleSlugs: new Set(['nano-banana-2-1-ext']),
      })
      assert.ok(
        badUnknownParent.errors.some((e) => e.includes('必须是有效模型 slug')),
        `expected invalid parent slug error, got: ${badUnknownParent.errors.join('; ')}`,
      )
    },
  )
})

const GOOD_CURATION = { reviewer: 'r', date: '2026-12-14', ip: 'none', music: 'none', sexual: 'none', ui: 'none', celeb: 'none', weak: 'none' }

test('clips curation: a clip without curation (old case) is red; a fully-none one is green; any category hit is red', async () => {
  const { validateClipsDirectory } = await import('./check-site-works.mjs')
  const root = makeTempDir('clips-curation-gate')
  try {
    const worksDir = path.join(root, 'works')
    const clipsDir = path.join(root, 'clips')
    fs.mkdirSync(worksDir)
    fs.mkdirSync(clipsDir)
    fs.writeFileSync(path.join(worksDir, 'magi-2.json'), JSON.stringify({ slug: 'magi-2', works: [{ url: 'https://x.com/a/status/1' }] }))
    const base = { id: 'x-1-2', workUrl: 'https://x.com/a/status/1', start: 2, end: 10, width: 1280, height: 720, bytes: 10, sha256: 'a'.repeat(64), posterSha256: 'b'.repeat(64), previewSha256: 'c'.repeat(64), previewBytes: 300000, screen: { sha256: 'a'.repeat(64), names: [] }, cover: { of: 'a'.repeat(64), at: 1, sha256: 'd'.repeat(64) } }
    const run = (clip) => {
      fs.writeFileSync(path.join(clipsDir, 'magi-2.json'), JSON.stringify({ slug: 'magi-2', clips: [clip] }))
      return validateClipsDirectory({ clipsDir, worksDir, eligibleSlugs: new Set(['magi-2']) }).errors
    }
    assert.ok(run(base).some((m) => /缺 curation/.test(m)), 'missing curation must be red')
    assert.deepEqual(run({ ...base, curation: GOOD_CURATION }), [])
    for (const key of ['ip', 'music', 'sexual', 'ui', 'celeb', 'weak']) {
      assert.ok(run({ ...base, curation: { ...GOOD_CURATION, [key]: 'hit' } }).some((m) => m.includes(`「${key}」命中`)), `${key}=hit must be red`)
    }
    const partial = { ...GOOD_CURATION }
    delete partial.music
    assert.ok(run({ ...base, curation: partial }).some((m) => /curation\.music/.test(m)), 'missing category must be red')
  } finally {
    cleanupTestTemp(root)
  }
})

test('site:clips add refuses a clip without curation and accepts one with all none', async () => {
  const { spawnSync } = await import('node:child_process')
  const script = path.join(dirOfMetaUrl(import.meta.url), 'site/clips.mjs')
  const before = spawnSync(process.execPath, [script, 'add', 'veo-3-1', 'https://www.youtube.com/watch?v=abcdefghijk', '1', '7'], { encoding: 'utf8' })
  assert.notEqual(before.status, 0)
  assert.match(before.stderr, /缺 curation/)
  const hit = spawnSync(process.execPath, [script, 'add', 'veo-3-1', 'https://www.youtube.com/watch?v=abcdefghijk', '1', '7', '--curation', JSON.stringify({ ...GOOD_CURATION, ip: 'hit' })], { encoding: 'utf8' })
  assert.notEqual(hit.status, 0)
  assert.match(hit.stderr, /ip/)
})

test('clips manifest: a clip whose workUrl is not in the model works file, or whose spec is off, is red; a sound one is green', async () => {
  const { validateClipsDirectory } = await import('./check-site-works.mjs')
  const root = makeTempDir('clips-gate')
  try {
    const worksDir = path.join(root, 'works')
    const clipsDir = path.join(root, 'clips')
    fs.mkdirSync(worksDir)
    fs.mkdirSync(clipsDir)
    fs.writeFileSync(path.join(worksDir, 'magi-2.json'), JSON.stringify({ slug: 'magi-2', works: [{ url: 'https://x.com/a/status/1' }] }))
    const good = { id: 'x-1-2', workUrl: 'https://x.com/a/status/1', start: 2, end: 10, width: 1280, height: 720, bytes: 10, sha256: 'a'.repeat(64), posterSha256: 'b'.repeat(64), previewSha256: 'c'.repeat(64), previewBytes: 300000, screen: { sha256: 'a'.repeat(64), names: [] }, cover: { of: 'a'.repeat(64), at: 1, sha256: 'd'.repeat(64) }, curation: GOOD_CURATION }
    const write = (clips) => fs.writeFileSync(path.join(clipsDir, 'magi-2.json'), JSON.stringify({ slug: 'magi-2', clips }))
    const run = () => validateClipsDirectory({ clipsDir, worksDir, eligibleSlugs: new Set(['magi-2']) }).errors
    write([good])
    assert.deepEqual(run(), [])
    write([{ ...good, workUrl: 'https://x.com/a/status/999' }])
    assert.ok(run().some((m) => /workUrl 不在/.test(m)))
    write([{ ...good, width: 400, height: 225 }])
    assert.ok(run().some((m) => /小于 480/.test(m)))
    write([{ ...good, previewBytes: 900000 }])
    assert.ok(run().some((m) => /预览版体积/.test(m)))
    write([{ ...good, end: 30 }])
    assert.ok(run().some((m) => /5–10 秒/.test(m)))
  } finally {
    cleanupTestTemp(root)
  }
})

// 认字记录取自线上放错过的两条片子与两条认得不准的好片子
const screened = (names) => ({ id: 'clip', sha256: 'a', screen: { sha256: 'a', names } })

test('反例：短片里中途出现别的模型名，门岗红', () => {
  const errors = validateClipScreen(screened([[0.3, 'MAGI-2'], [4, 'Seedance2.5']]), 'magi-2', 'magi-2.json#1')
  assert.equal(errors.length, 1)
  assert.match(errors[0], /第 4 秒写着「Seedance2\.5」/)
})

test('自己的名字认得走样（可灵30、1.al）不算别的模型', () => {
  assert.deepEqual(validateClipScreen(screened([[0.3, '可灵30']]), 'kling-3-0', 'a'), [])
  assert.deepEqual(validateClipScreen(screened([[4, 'Happy Horse 1.al']]), 'happyhorse-1-1', 'b'), [])
})
