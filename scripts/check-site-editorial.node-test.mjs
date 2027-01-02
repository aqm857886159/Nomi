import assert from 'node:assert/strict'
import test from 'node:test'
import { findEditorialProblems } from './check-site-editorial.mjs'
import { SECTION_HEADINGS } from './marketing/library/editorial.mjs'
import { launchStatus, standaloneReady, validateLaunches } from './marketing/library/launches.mjs'

const today = new Date('2026-10-01T12:00:00Z')
const vendor = { key: 'kie', name: 'Kie.ai', authType: 'bearer' }
const model = (slug, extra = {}) => ({ slug, canonicalId: `${slug} id`, label: slug, kind: 'video', lifecycle: 'flagship', recognized: true, vendors: [vendor], ...extra })
const data = {
  models: [
    model('alpha'),
    model('retired', { lifecycle: 'legacy' }),
    model('bridge-only', { vendors: [{ key: 'comfyui', name: 'ComfyUI', authType: 'none' }] }),
  ],
}

function intro(locale, { front = {}, headings = SECTION_HEADINGS[locale], body = null, drop = [] } = {}) {
  const fields = {
    model: 'alpha id',
    maker: 'Alpha Labs',
    checkedAt: '2026-09-28',
    headline: 'A one-line positioning that is long enough to stand on its own as a lede.',
    ...front,
  }
  for (const key of drop) delete fields[key]
  const { sources: givenSources, ...scalars } = fields
  const sources = givenSources ?? [{ title: 'Alpha announcement', url: 'https://alpha.example/blog/launch' }]
  const lines = ['---', ...Object.entries(scalars).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)]
  if (!drop.includes('sources')) {
    lines.push(sources.length ? 'sources:' : 'sources: []')
    for (const source of sources) lines.push(`  - title: ${JSON.stringify(source.title ?? '')}`, `    url: ${JSON.stringify(source.url ?? '')}`)
  }
  lines.push('---', '', body ?? headings.map((heading) => `## ${heading}\n\n- a point`).join('\n\n'))
  return lines.join('\n')
}

const goodFiles = () => new Map([['alpha.zh-CN.md', intro('zh-CN')], ['alpha.en.md', intro('en')]])
const mockLookup = (_benchId, slug) => (slug === 'alpha' ? { rank: 1, elo: 1200, ci: 10, votes: 1000 } : null)
const problemsOf = (files, extra = {}) => findEditorialProblems({ files, data, today, lookupBenchmarkRow: mockLookup, ...extra })
const only = (files, pattern) => {
  const matches = problemsOf(files).filter((problem) => pattern.test(problem))
  assert.ok(matches.length >= 1, `expected a problem matching ${pattern}, got ${JSON.stringify(problemsOf(files))}`)
  return matches
}

test('a well-formed zh + en pair for an eligible model passes', () => {
  assert.deepEqual(problemsOf(goodFiles()), [])
})

test('red: the front matter model must equal the catalog canonical id', () => {
  const files = goodFiles()
  files.set('alpha.en.md', intro('en', { front: { model: 'alpha' } }))
  only(files, /前言 model 写的是「alpha」，目录里这个模型的身份是「alpha id」/)
})

test('red: an intro whose model left the catalog is an orphan', () => {
  const files = goodFiles()
  files.set('ghost.zh-CN.md', intro('zh-CN'))
  files.set('ghost.en.md', intro('en'))
  only(files, /ghost\.zh-CN\.md: 孤儿介绍.*已经没有 ghost/)
})

test('red: an intro for a model that no longer gets a page is an orphan too', () => {
  for (const slug of ['retired', 'bridge-only']) {
    const files = goodFiles()
    files.set(`${slug}.zh-CN.md`, intro('zh-CN'))
    files.set(`${slug}.en.md`, intro('en'))
    only(files, new RegExp(`${slug}\\.en\\.md: 孤儿介绍.*不再上官网`))
  }
})

test('red: zh and en intros come in pairs', () => {
  only(new Map([['alpha.zh-CN.md', intro('zh-CN')]]), /alpha: 缺 en 版/)
})

test('red: bad file names, missing front matter and broken YAML are reported, not thrown', () => {
  only(new Map([['Alpha Notes.md', 'x']]), /文件名必须是/)
  only(new Map([['alpha.en.md', '# no front matter']]), /没有 --- 包起来的前言/)
  only(new Map([['alpha.en.md', '---\nmodel: [unclosed\n---\n\n## x']]), /前言 YAML 解析失败/)
})

test('red: required fields, unknown fields and non-empty text', () => {
  const files = goodFiles()
  files.set('alpha.en.md', intro('en', { drop: ['maker', 'headline'] }))
  only(files, /缺字段 maker/)
  only(files, /缺字段 headline/)
  files.set('alpha.en.md', intro('en', { front: { chekedAt: '2026-09-28' } }))
  only(files, /多余或拼错的字段 chekedAt/)
})

test('red: every source needs a title and an http(s) link, from a maker site, once', () => {
  const withSources = (sources) => new Map([...goodFiles(), ['alpha.en.md', intro('en', { front: { sources } })]])
  only(withSources([]), /sources 至少要有一条官方出处/)
  only(withSources([{ title: '', url: 'https://alpha.example/a' }]), /sources\[0\] 缺标题/)
  only(withSources([{ title: 'T', url: 'ftp://alpha.example/a' }]), /不是 http\(s\) 链接/)
  only(withSources([{ title: 'T', url: 'not a url' }]), /不是 http\(s\) 链接/)
  only(withSources([{ title: 'T', url: 'https://medium.com/@someone/post' }]), /medium\.com 不是厂商或供应商自己的站点/)
  only(withSources([{ title: 'T', url: 'https://www.zhihu.com/question/1' }]), /www\.zhihu\.com 不是厂商或供应商自己的站点/)
  only(withSources([{ title: 'A', url: 'https://alpha.example/a' }, { title: 'B', url: 'https://alpha.example/a' }]), /url 重复/)
})

test('red: the check date must be a real date and not in the future; released may be month-only but not later than the check', () => {
  const withFront = (front) => new Map([...goodFiles(), ['alpha.en.md', intro('en', { front })]])
  only(withFront({ checkedAt: '2026-13-40' }), /checkedAt 必须是真实的 YYYY-MM-DD/)
  only(withFront({ checkedAt: '2027-01-01' }), /checkedAt 2027-01-01 写在了未来/)
  only(withFront({ released: '2026-10-05' }), /released 2026-10-05 晚于核对日期/)
  only(withFront({ released: 'last spring' }), /released 必须是官方给出的/)
  assert.deepEqual(problemsOf(withFront({ released: '2026-02' })), [], 'a month-only release date is allowed')
  assert.deepEqual(problemsOf(withFront({ released: '2026-02-18' })), [])
})

test('red: the body must be exactly the four agreed sections, in order, with no level-1 heading', () => {
  const swapped = [...SECTION_HEADINGS.en].reverse()
  const files = goodFiles()
  files.set('alpha.en.md', intro('en', { headings: swapped }))
  only(files, /正文必须正好是四节/)
  files.set('alpha.en.md', intro('en', { headings: [...SECTION_HEADINGS.en, 'Bonus section'] }))
  only(files, /正文必须正好是四节/)
  files.set('alpha.zh-CN.md', intro('zh-CN', { headings: SECTION_HEADINGS.en }))
  only(files, /alpha\.zh-CN\.md: 正文必须正好是四节/)
  files.set('alpha.en.md', intro('en', { body: `# A title\n\n${SECTION_HEADINGS.en.map((heading) => `## ${heading}\n\n- x`).join('\n\n')}` }))
  only(files, /正文里有一级标题/)
})

test('a "## " line inside a code block is not a section', () => {
  const fenced = `${SECTION_HEADINGS.en.map((heading, index) => `## ${heading}\n\n${index === 2 ? '```text\n## not a heading\n```\n' : '- x'}`).join('\n\n')}`
  const files = goodFiles()
  files.set('alpha.en.md', intro('en', { body: fenced }))
  assert.deepEqual(problemsOf(files), [])
})

test('pages and intros must match both ways when page paths are given', () => {
  const pagePaths = ['marketing/models/alpha.html', 'marketing/en/models/alpha.html', 'marketing/models.html', 'marketing/models/compare.html', 'marketing/en/models/compare.html']
  assert.deepEqual(problemsOf(goodFiles(), { pagePaths }), [])

  const withStrayPage = [...pagePaths, 'marketing/models/ghost.html', 'marketing/en/models/ghost.html']
  const stray = problemsOf(goodFiles(), { pagePaths: withStrayPage })
  assert.ok(stray.some((problem) => /marketing\/models\/ghost\.html: 页面还在，但没有对应的 zh-CN 介绍/.test(problem)), JSON.stringify(stray))
  assert.ok(stray.some((problem) => /marketing\/en\/models\/ghost\.html: 页面还在，但没有对应的 en 介绍/.test(problem)), JSON.stringify(stray))

  const missingPage = problemsOf(goodFiles(), { pagePaths: ['marketing/models/alpha.html'] })
  assert.ok(missingPage.some((problem) => /alpha: 介绍写好了，但官网没有 en 的页面/.test(problem)), JSON.stringify(missingPage))
})

test('optional structured SEO fields validate verdict, bestFor, notFor, evaluation, cases, faqs, and relatedModels', () => {
  const validFiles = new Map([
    ['alpha.zh-CN.md', intro('zh-CN', {
      front: {
        verdict: '直接结论：适合需要原生音画同步的短片。',
        bestFor: ['多镜头叙事'],
        notFor: ['超长口播'],
        evaluation: [
          { benchmark: 'aa-video-t2v', variant: 'Pro', summary: '公开评测表现稳定，动态指令遵循与文字清晰度兼备。' },
          { benchmark: 'higgsfield-video', summary: '社区盲测胜率领先，多段叙事一致性突出。' },
          { benchmark: 'aa-video-i2v', status: 'unlisted', summary: '公开榜单暂未单独收录该型号。' },
          { source: 'Alpha 官方技术报告', url: 'https://alpha.example/report', date: '2026-09-28', claim: '官方测试延迟降低 30%', summary: '厂商自测报告。' },
        ],
        cases: [{ title: '案例 1', scenario: '产品展示', settings: '16:9 · 1080p', prompt: 'Clean studio shot of a watch.' }],
        faqs: [{ q: '最长多久？', a: '30 秒。' }],
        relatedModels: ['retired'],
      },
    })],
    ['alpha.en.md', intro('en', {
      front: {
        verdict: 'Direct takeaway for native audio-video short scenes.',
        bestFor: ['Multi-shot cuts'],
        notFor: ['Long talking heads'],
        evaluation: [
          { benchmark: 'aa-video-t2v', variant: 'Pro', summary: 'Consistent public leaderboard performance with crisp signage.' },
          { benchmark: 'higgsfield-video', summary: 'Strong blind pairwise preference on multi-shot continuity.' },
          { benchmark: 'aa-video-i2v', status: 'unlisted', summary: 'Not listed separately on this public leaderboard yet.' },
          { source: 'Alpha Technical Report', url: 'https://alpha.example/report', date: '2026-09-28', claim: '30% lower inference latency', summary: 'Vendor report.' },
        ],
        cases: [{ title: 'Case 1', scenario: 'Product reveal', settings: '16:9 · 1080p', prompt: 'Clean studio shot of a watch.' }],
        faqs: [{ q: 'How long?', a: 'Up to 30 seconds.' }],
        relatedModels: ['retired'],
      },
    })],
  ])
  assert.deepEqual(problemsOf(validFiles), [])

  const badRel = goodFiles()
  badRel.set('alpha.en.md', intro('en', { front: { relatedModels: ['alpha'] } }))
  only(badRel, /relatedModels 不能包含自己/)

  const unknownRel = goodFiles()
  unknownRel.set('alpha.en.md', intro('en', { front: { relatedModels: ['does-not-exist'] } }))
  only(unknownRel, /不在模型目录里/)

  // 旧写法（自由文字 metric + 榜单首页地址 + 波浪号区间）必须在结构上被拦截
  const legacyMetric = goodFiles()
  legacyMetric.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ source: 'Higgsfield Video Arena', url: 'https://higgsfield.ai', date: '2026-09-28', metric: '#1 overall · ~1,173–1,199 Elo', summary: 'old' }] },
  }))
  only(legacyMetric, /已废除自由文字 metric/)
  only(legacyMetric, /指向榜单站点/)

  const badBenchmarkId = goodFiles()
  badBenchmarkId.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ benchmark: 'unknown-board', summary: 'Qualitative note only.' }] },
  }))
  only(badBenchmarkId, /不是已登记的榜单 id/)

  const benchmarkWithManualUrlOrMetric = goodFiles()
  benchmarkWithManualUrlOrMetric.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ benchmark: 'higgsfield-video', url: 'https://higgsfield.ai', metric: '~1,173 Elo', summary: 'Qualitative note only.' }] },
  }))
  only(benchmarkWithManualUrlOrMetric, /不许手写 url/)
  only(benchmarkWithManualUrlOrMetric, /不许手写 metric/)

  const manualNumbersInFrontmatter = goodFiles()
  manualNumbersInFrontmatter.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ benchmark: 'aa-video-t2v', date: '2026-09-28', rank: 1, elo: 1171, ci: 11, votes: 1000, summary: 'Qualitative note only.' }] },
  }))
  only(manualNumbersInFrontmatter, /不许在前言手写 rank/)
  only(manualNumbersInFrontmatter, /不许在前言手写 elo/)
  only(manualNumbersInFrontmatter, /不许在前言手写 votes/)

  const summaryWithDigits = goodFiles()
  summaryWithDigits.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ benchmark: 'aa-video-t2v', summary: 'Places #2 with 1,156 Elo across 8,411 samples.' }] },
  }))
  only(summaryWithDigits, /summary 不许写数字或名次/)

  const missingFromSnapshot = findEditorialProblems({
    files: new Map([
      ['alpha.zh-CN.md', intro('zh-CN', { front: { evaluation: [{ benchmark: 'aa-video-t2v', summary: '定性说明无数字。' }] } })],
      ['alpha.en.md', intro('en', { front: { evaluation: [{ benchmark: 'aa-video-t2v', summary: 'Qualitative note only.' }] } })],
    ]),
    data,
    today,
    lookupBenchmarkRow: () => null,
  })
  assert.ok(missingFromSnapshot.some((p) => /在榜单快照 aa-video-t2v\.json 中找不到 slug "alpha"/.test(p)), JSON.stringify(missingFromSnapshot))

  const fuzzyOfficialClaim = goodFiles()
  fuzzyOfficialClaim.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ source: 'Alpha Report', url: 'https://alpha.example/report', date: '2026-09-28', claim: '~1,173–1,199 Elo', summary: 'x' }] },
  }))
  only(fuzzyOfficialClaim, /不许写波浪号或「约」等模糊分数/)

  const badEvalHost = goodFiles()
  badEvalHost.set('alpha.en.md', intro('en', {
    front: { evaluation: [{ source: 'Reddit', url: 'https://reddit.com/r/ai', date: '2026-09-28', claim: '#1', summary: 'nope' }] },
  }))
  only(badEvalHost, /不是官方\/公开评测站点/)

  const badBenchmarkSourceHomepage = goodFiles()
  badBenchmarkSourceHomepage.set('alpha.en.md', intro('en', {
    front: { sources: [{ title: 'Higgsfield', url: 'https://higgsfield.ai' }] },
  }))
  only(badBenchmarkSourceHomepage, /不是 benchmarks\.mjs 登记的具体榜单页地址/)

  const badAaDeadPath = goodFiles()
  badAaDeadPath.set('alpha.en.md', intro('en', {
    front: { sources: [{ title: 'AA', url: 'https://artificialanalysis.ai/leaderboards/videos' }] },
  }))
  only(badAaDeadPath, /不是 benchmarks\.mjs 登记的具体榜单页地址/)

  const unquotedHash = goodFiles()
  unquotedHash.set('alpha.en.md', intro('en', { front: { verdict: 'placeholder' } }).replace(/^verdict: .*$/m, 'verdict: Ranked #1 overall on the leaderboard with strong fidelity.'))
  only(unquotedHash, /未加引号且含 " #"/)
})

test('red: offline editorial check rejects placeholder hosts (example.com/org/net) in sources and evaluation', () => {
  for (const url of [
    'https://example.com/official-model-card',
    'https://docs.example.org/model',
    'https://example.net/release',
  ]) {
    const badSource = goodFiles()
    badSource.set('alpha.en.md', intro('en', { front: { sources: [{ title: 'Fake', url }] } }))
    only(badSource, /alpha\.en\.md: sources\[0\]\.url.*占位地址.*官方出处/)

    const badEval = goodFiles()
    badEval.set('alpha.en.md', intro('en', {
      front: { evaluation: [{ source: 'Fake Report', url, date: '2026-09-28', claim: 'Pending', summary: 'x' }] },
    }))
    only(badEval, /alpha\.en\.md: evaluation\[0\]\.url.*占位地址.*官方出处/)
  }
})

test('新上架：能不能用从目录和发版记录算，没带它的版本不说能用', () => {
  const listed = { releasedVersion: '0.2.0', models: [model('alpha')] }
  assert.equal(launchStatus('alpha', { ...listed, models: [] }, {}).state, 'none')
  assert.equal(launchStatus('alpha', listed, {}).state, 'next')
  assert.equal(launchStatus('alpha', listed, { alpha: '0.3.0' }).state, 'next')
  assert.deepEqual(launchStatus('alpha', listed, { alpha: '0.2.0' }), { state: 'available', since: '0.2.0' })
})

test('新上架：手填状态、没有价、进了目录还留着抄来的参数，都红', () => {
  const launch = { slug: 'alpha', specs: {}, status: 'available' }
  const problems = validateLaunches({ launches: [launch], data: { models: [model('alpha')] }, pricingMap: {}, hasEditorial: () => false })
  assert.equal(problems.length, 3, problems.join('\n'))
})

test('新上架：没成片的记录不许有页面，页面在就红', () => {
  const launch = { sample: { clip: { src: '/demo.mp4', poster: '/demo.webp' } } }
  assert.equal(standaloneReady(launch), true)
  assert.equal(standaloneReady({ ...launch, pendingSwaps: ['hero'] }), false)
  assert.equal(standaloneReady({ ...launch, shots: [{ clip: null }] }), false)
  assert.equal(standaloneReady({ ...launch, guide: {} }), false)
  const pagePaths = ['marketing/models/alpha.html', 'marketing/en/models/alpha.html', 'marketing/models/beta.html']
  const problems = problemsOf(goodFiles(), { pagePaths, launches: [{ slug: 'beta', specs: {}, sample: { clip: null, asked: [] } }], pricingMap: { beta: { rows: [{}] } } })
  assert.ok(problems.some((line) => line.startsWith('marketing/models/beta.html: 页面还在')), problems.join('\n'))
})
