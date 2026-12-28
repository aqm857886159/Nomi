// 片段还挂在网页链接上时点「导出 MP4」——R13 零额度真机走查，用登记过的真素材。
// 2026-12-23 实测旧代码：时间轴 4 秒，成片 5.25 秒、没有声音，却报「已导出」；链接失效只说「导出失败」。
//
//   ① 视频和配乐都是网页链接、打开项目时没存下来：点导出就存好，成片画面、声音、时间轴一样长，配乐真的听得到；
//      同一条地址只取一遍；再导一次一遍都不取。
//   ② 全在本机：一遍都不取，成片同样三个数一样长（本机素材不许被重新下载）。
//   ③ 图片、同一条视频链接用三次：各取一遍，成片里每一段都是那一段的画面。
//   ④ 打开项目时就存下来的（来源节点早删了的也算）：链接随后过期照样导得出，我们自己每条地址只取一遍；
//      页面里除了播放器边放边读，没有别的代码去取。
//   ⑤ 存完以后删一段再撤销、关掉重开、链接也过期了：用的还是那份本机文件，不再去网上取。
//      来源节点早删了、片段上只剩网页链接的，一样：预览里视频和配乐都放得出，再导一遍都不取；
//      存下来的文件被删、链接还活着，就只重新存那一份。
//   ⑥ 下到一半断开、整个连不上：不出成片、不留半个文件，点名；网络好了再点一次就导出。
//   ⑦ 下载中取消：时间轴一处没变、没有成片；再点一次接着用已经在下的那一份。
//   ⑧ 链接死了、本机文件被删：不出成片、不建任务，一次点名全部，中英各一份。
//   ⑨ 同一条死链接在画布节点、时间轴预览、右下角小预览里说的是同一个原因，中英各一份。
//   ⑩ 让 Nomi 自己导（它真的调 export_video，不是走查去点按钮）：链接死了，它拿到的是点名的原因，不会说「正在导出」；
//      存素材时点停、任务刚开时点停，都停得下、不留半个文件；马上再叫一次就真有成片；链接死了但存过，照样有成片。
//
// 用法：pnpm run build && node tests/ux/export-web-media.walk.mjs [--only <情形>]
import fs from 'node:fs'
import { clickOrFail, expectAbsent, proveProbe } from './_assert.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { CLIP_FRAMES, FPS, PICTURE_AT, check, checkFilm, finish, likeness, local, outDir, passedChecks, picture, scene, shotLabel, until, video, webFilm } from './_webMediaScene.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { APPROVAL_CARD, COMPOSER_INPUT, COMPOSER_SEND, COMPOSER_STOP, INTERVENTION_CONFIRM, PREVIEW_PANEL, PROCESS, PROCESS_FAILED, TOOL_ERROR, TOOL_RECEIPT, chooseAssistantModel, hasToolResult, openProcess, recorded } from './agent-runtime-walk-support.mjs'

const MIN = JSON.parse(fs.readFileSync(new URL('../../electron/shared/mainWindowSize.json', import.meta.url), 'utf8'))

try {
  await scene('web', { whileOpening: 503, clips: webFilm }, async ({ web, exportFilm, films, film, taken, deleteAndUndo, onDisk, reopen, shot }) => {
    web(200)
    await exportFilm()
    check(films().length === 1, '网页片段：点一次就导出了成片', films())
    checkFilm(film(films()[0]), '网页片段')
    check([...taken].sort().join() === '/music.m4a,/video.mp4', '导出时每条地址只取一遍', taken)
    await shot('exported')
    web(200)
    await exportFilm()
    check(films().length === 2 && taken.length === 0, '再导一次：一遍都不取', taken)

    await deleteAndUndo()
    const saved = () => onDisk().generationCanvas.nodes.map((node) => node.result.url)
    await until('节点的本机地址存进项目文件', () => saved().every((url) => url.startsWith('nomi-local://')))
    const before = saved()
    web(404)
    await reopen()
    await exportFilm()
    check(films().length === 3 && taken.length === 0, '撤销、关掉重开、链接也过期了再导：一遍都不取', taken)
    checkFilm(film(films().at(-1)), '重开以后')
    check(saved().join() === before.join(), '重开以后节点还是那份本机文件', saved())
  })

  await scene('no-source', {
    whileOpening: 503, clips: (origin) => webFilm(origin).map(([id, type, title, url]) => [id, type, title, url, false]),
  }, async ({ win, web, exportFilm, films, film, taken, savedFiles, deleteAndUndo, reopen, shot }) => {
    await until('打开项目时，来源已删的两段也来取过', () => taken.length === 2)
    web(200)
    await exportFilm()
    check(films().length === 1, '来源节点已删：导出了成片', films())
    check([...taken].sort().join() === '/music.m4a,/video.mp4', '来源节点已删：每条地址只取一遍', taken)
    await deleteAndUndo()
    web(404)
    await reopen()
    for (const kind of ['video', 'audio']) {
      const player = await win().locator(`.workbench-preview-player ${kind}`).first().elementHandle()
      await win().waitForFunction((el) => el.src.startsWith('nomi-local:') && el.readyState >= 2, player, { timeout: stationTimeout({ operations: 2 }) })
    }
    check(true, '撤销、关掉重开、链接过期：预览里视频和配乐放的都是存过的那份')
    await win().locator('[data-clip-id="c-video"] [data-clip-layer="picture"] > span').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 4 }) })
    check(true, '撤销、关掉重开、链接过期：时间轴上的胶片条也抽得出来')
    await shot('reopened')
    await exportFilm()
    check(films().length === 2 && taken.length === 0, '撤销、关掉重开、链接过期再导：一遍都不取', taken)
    checkFilm(film(films().at(-1)), '重开、链接过期')
    fs.rmSync(savedFiles().find((file) => file.endsWith('.mp4')))
    web(200)
    await exportFilm()
    check(films().length === 3 && taken.join() === '/video.mp4', '存下来的视频被删了、链接还活着：只重新存这一份', taken)
    checkFilm(film(films().at(-1)), '重新存过以后')
  })

  await scene('local', {
    whileOpening: 200,
    clips: () => [['video', 'video', '镜头一', local('video.mp4'), true], ['music', 'audio', '配乐', local('music.m4a'), true]],
  }, async ({ exportFilm, films, film, taken }) => {
    await exportFilm()
    check(films().length === 1, '全在本机：导出了成片', films())
    checkFilm(film(films()[0]), '全在本机')
    check(taken.length === 0, '全在本机：一遍都不取', taken)
  })

  const PIECE = 72
  await scene('shapes', {
    whileOpening: 503,
    clips: (origin) => [
      ['picture', 'image', '定妆照', `${origin}/picture.png`, true, PIECE],
      ...['一', '二', '三'].map((order, index) => [`v${index}`, 'video', `镜头${order}`, `${origin}/video.mp4`, true, PIECE]),
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true, PIECE * 4],
    ],
  }, async ({ web, exportFilm, films, film, taken }) => {
    // 先用抽图的那一帧校准。若把后面的运动画面也算进来，原图和自己都对不上。
    const reference = likeness(video, PICTURE_AT, picture, 0)
    check(reference > 0.9, `原视频抽图那一帧和图片相同（对照 ${reference}）`, reference)
    web(200)
    await exportFilm()
    check(films().length === 1, '图片加同一条视频用三次：导出了成片', films())
    checkFilm(film(films()[0]), '图片加同一条视频', PIECE * 4 / FPS)
    check([...taken].sort().join() === '/music.m4a,/picture.png,/video.mp4', '同一条链接用三次只取一遍', taken)
    const alike = [likeness(film(films()[0]), 1, picture, 0), ...[1, 2, 3].map((index) => likeness(film(films()[0]), index * PIECE / FPS + 1, video, 1))]
    check(alike.every((value) => value > 0.9), `四段画面都是各自素材的画面（像的程度 ${alike.join(' / ')}）`, alike)
    const mixed = likeness(film(films()[0]), 1, video, 1)
    check(mixed < 0.9, `图片那段不是视频的画面（对照 ${mixed}）`, mixed)
  })

  await scene('once', {
    whileOpening: 200,
    clips: (origin) => [
      ['video', 'video', '镜头一', `${origin}/video.mp4`, true, CLIP_FRAMES / 2],
      ['orphan', 'video', '来源已删的那段', `${origin}/orphan.mp4`, false, CLIP_FRAMES / 2],
      ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
    ],
  }, async ({ win, web, exportFilm, films, film, taken, inPage, savedFiles }) => {
    await switchWorkspace(win(), 'generation')
    await win().locator('[data-node-id="n-music"]').first().waitFor({ timeout: stationTimeout({ operations: 1 }) })
    await until('三条都存进项目', () => savedFiles().length === 3)
    const onOpen = [...taken]
    web(404)
    await switchWorkspace(win(), 'preview')
    await exportFilm()
    check(films().length === 1, '打开时就存下来、链接随后过期：照样导出了成片', films())
    checkFilm(film(films()[0]), '打开时就存下来的')
    check(onOpen.sort().join() === '/music.m4a,/orphan.mp4,/video.mp4' && taken.length === 0, '从打开到导出，我们自己每条地址只取一遍', { onOpen, taken })
    check(inPage.every((one) => !one.startsWith('empty ')), `页面里去取的只有播放器自己（${inPage.length} 次），没有别的代码`, inPage)
  })

  await scene('broken-off', { whileOpening: 503, clips: webFilm }, async ({ web, webDown, webUp, exportFilm, films, film, jobs, assets, said, shot }) => {
    const before = assets()
    const names = [`0:00 处的「${shotLabel('zh-CN', 1)} · 镜头一」、0:00 处的「配乐」的素材链接现在连不上，这次没有开始。检查网络，再来一次。`]
    const stopped = async (label) => {
      await exportFilm()
      const lines = await said()
      check(lines.join() === names.join(), `${label}：点名哪两段、检查网络再来`, lines)
      check(films().length === 0 && jobs().length === 0 && assets().join() === before.join(), `${label}：没有成片、没建任务、不留半个文件`, { films: films(), jobs: jobs(), assets: assets() })
    }
    web('half')
    await stopped('下到一半断开')
    await shot('named')
    await webDown()
    await stopped('整个连不上')
    await webUp()
    web(200)
    await exportFilm()
    check(films().length === 1, '网络好了再点一次：导出了成片', films())
    checkFilm(film(films()[0]), '网络好了以后')
  })

  await scene('cancel', { whileOpening: 503, clips: webFilm }, async ({ win, web, release, clickExport, exportEnds, exportFilm, films, film, jobs, clips, taken, shot }) => {
    const before = await clips()
    await exportFilm()
    const error = win().locator('[data-preview-export-error]')
    const errorShows = await proveProbe(error, '连不上时导出，出错那一行会出来')
    web('hold')
    await clickExport()
    await until('两条都在下', () => taken.length === 2)
    await shot('downloading')
    await clickOrFail(win().locator('[data-shell-topbar] [data-shell-export][data-export-busy="true"]:visible'), uiText('zh-CN', 'timelinePreview.exportBusyReason'))
    // 两条素材都还在下载，未分配主进程作业号。打开任务面板不能顺手取消。
    const preparing = win().locator('[data-nomi-right-panel="tasks"] [data-preview-export][data-task-id="preview-export"]')
    await clickOrFail(preparing.locator('[data-task-action="cancel_preview_export"]'), '取消正在准备的这次导出')
    await exportEnds()
    check(films().length === 0 && jobs().length === 0, '下载中取消：没有成片，也没建任务', { films: films(), jobs: jobs() })
    check((await clips()).join() === before.join(), '下载中取消：时间轴一处没变', await clips())
    await expectAbsent(error, { provenBy: errorShows, message: '下载中取消：不当成出错' })
    check(true, '下载中取消：不当成出错，上一次的错也收掉了')
    await shot('cancelled')
    release()
    await exportFilm()
    check(films().length === 1 && taken.length === 2, '再点一次：接着用已经在下的那一份', taken)
    checkFilm(film(films()[0]), '取消以后再导')
  })

  await scene('agent', { agent: true, probeCanWait: true, whileOpening: 503, clips: webFilm }, async ({ win, web, release, holdProbe, fixture, films, film, jobs, jobEnds, assets, taken, shot }) => {
    const panel = win().locator(PREVIEW_PANEL)
    const entry = win().locator('[data-shell-topbar] [data-shell-nomi-entry][aria-pressed="false"]')
    if (await entry.count()) await clickOrFail(entry.first(), '打开 Nomi 面板')
    await panel.waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await chooseAssistantModel(win(), FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)
    const resultOf = (body, id) => {
      const { content } = body.messages.find((message) => message.role === 'tool' && message.tool_call_id === id)
      return typeof content === 'string' ? content : JSON.stringify(content)
    }
    const confirm = panel.locator(APPROVAL_CARD).first().locator(INTERVENTION_CONFIRM)
    /** 点头，直到这件事发生。 */
    const approveUntil = async (label, happened) => {
      const end = Date.now() + stationTimeout({ operations: 4 })
      while (!happened()) {
        if (Date.now() > end) throw new Error(`WALK FAIL: 等不到「${label}」`)
        if (await confirm.isVisible()) await confirm.click({ noWaitAfter: true })
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    /** 人说一句，Nomi 先读时间轴、再调 export_video。 */
    const ask = async (turn, words) => {
      const read = `read-${turn}`, start = `export-${turn}`
      const reads = fixture.expectText({ label: `${turn}: read the timeline`, match: (body) => flattenRequestText(body).includes(words) && !hasToolResult(body, read), reply: { type: 'tool', id: read, name: 'read_timeline', args: {} } })
      const starts = fixture.expectText({ label: `${turn}: export it`, match: (body) => hasToolResult(body, read) && !hasToolResult(body, start), reply: { type: 'hold' } })
      await panel.locator(COMPOSER_INPUT).fill(words)
      await clickOrFail(panel.locator(COMPOSER_SEND), `发送：${words}`)
      await recorded(reads.received, 'read_timeline')
      const { body } = await recorded(starts.received, 'export_video')
      return { start, go: () => starts.release({ type: 'tool', id: start, name: 'export_video', args: { expectedRevision: /"revision"\s*:\s*"([^"]+)"/.exec(resultOf(body, read))[1], resolution: '1080p' } }) }
    }
    /** 导出那一步交回给 Nomi 的话。 */
    const askAndHear = async (turn, words) => {
      const { start, go } = await ask(turn, words)
      const ends = fixture.expectText({ label: `${turn}: the outcome returns`, match: (body) => hasToolResult(body, start), reply: { type: 'text', text: `WALK_${turn}_DONE` } })
      let outcome = null
      void ends.received.then((wire) => { outcome = resultOf(wire.body, start) })
      go()
      await approveUntil('导出那一步的结果', () => outcome)
      await panel.getByText(`WALK_${turn}_DONE`).first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
      return outcome
    }
    /** 对话里最近那次「准备导出」自己是什么样：收起的那一行写着导出没成，点开是红条。 */
    const step = () => panel.locator(TOOL_RECEIPT).filter({ hasText: uiText('zh-CN', 'agentResident.toolExport') }).last().getAttribute('data-status')
    const reasons = panel.locator(TOOL_ERROR)
    const before = assets()
    const nothingLeft = (label) => check(films().length === 0 && jobs().length === 0 && assets().join() === before.join(), `${label}：没有成片、没建任务、不留半个文件`, { films: films(), jobs: jobs(), assets: assets() })

    web(404)
    const refused = await askAndHear('dead', '把片子导出来')
    check(['镜头一', '配乐'].every((name) => refused.includes(name)) && refused.includes(uiTextWith('zh-CN', 'runtime.export.media.link-expired', { of: '', kind: '' })), 'Nomi 导出、链接死了：它拿到的是哪几段、为什么', refused)
    check(!refused.includes('The export is running'), 'Nomi 导出、链接死了：不会说「正在导出」', refused)
    const row = panel.locator(PROCESS).last()
    check((await row.locator(PROCESS_FAILED).innerText()).includes(uiText('zh-CN', 'agentResident.toolExport')), 'Nomi 导出、链接死了：不用点开，行上就写着导出没成', await row.innerText())
    await openProcess(row)
    check(await step() === 'output-error' && await reasons.count() === 1 && await reasons.isVisible(), 'Nomi 导出、链接死了：对话里那一步是没做成，不是「完成」', await step())
    const told = refused.slice(0, refused.indexOf('\nNext:')), oneLine = (text) => text.replace(/\s+/g, ' ')
    check(oneLine(await reasons.innerText()).startsWith(oneLine(told)), 'Nomi 导出、链接死了：红条上写的和它拿到的是同一句', { told, line: await reasons.innerText() })
    await clickOrFail(reasons.getByRole('button', { name: uiText('zh-CN', 'agentPanelV4.expand') }), '展开原因')
    check(await reasons.locator('pre').innerText() === told, 'Nomi 导出、链接死了：点开是每一段各一句', await reasons.innerText())
    nothingLeft('Nomi 导出、链接死了')
    await shot('named')

    /** 叫它导，等到那一刻点停。 */
    const askThenStop = async (turn, words, label, moment) => {
      const { go } = await ask(turn, words)
      go()
      await approveUntil(label, moment)
      await clickOrFail(win().locator(`${PREVIEW_PANEL} ${COMPOSER_STOP}`), `${label}，点停`)
      await win().locator(`${PREVIEW_PANEL} ${COMPOSER_STOP}`).waitFor({ state: 'detached', timeout: stationTimeout({ operations: 1 }) })
    }
    web('hold')
    await askThenStop('stop', '链接修好了，再导一次', '开始存素材', () => taken.length === 2)
    nothingLeft('存素材时点停')
    await shot('stopped')

    release()
    web(200)
    // 人点停的那一步本来就挂一条红条，不是导出特有的；这里只管真开始导出时不多挂一条。
    const barsBefore = await reasons.count()
    const started = await askAndHear('again', '还是导出来吧')
    check(started.includes('The export is running'), '停完马上再叫一次：Nomi 说正在导出', started)
    check(await step() === 'output-available' && await reasons.count() === barsBefore, '停完马上再叫一次：对话里那一步是做成了，没有多一条红条', await step())
    await until('成片写好', () => films().length === 1)
    check(jobs().length === 1, '只有这一次建了任务', jobs())
    checkFilm(film(films()[0]), 'Nomi 导出的成片')
    await shot('exported')

    web(404)
    const saved = await askAndHear('saved', '再导一份')
    check(saved.includes('The export is running'), 'Nomi 导出、链接死了但存过：正在导出', saved)
    await until('第二份成片写好', () => films().length === 2)
    check(taken.length === 0, 'Nomi 导出、链接死了但存过：一遍都不取', taken)
    checkFilm(film(films().at(-1)), 'Nomi 导出、链接死了但存过')

    const probe = holdProbe()
    await askThenStop('started', '再来一份', '素材在手，任务正要开', () => probe.stopped())
    probe.letGo()
    await until('刚开的那个任务停下', () => jobEnds().filter((status) => status === 'cancelled').length === 1)
    check(films().length === 2 && jobEnds().length === 3, '任务刚开时点停：任务一起停掉，没有第三份成片', { films: films(), jobs: jobEnds() })
  })

  const LONG = '雨夜书店门口她回头看了一眼路灯下的人影然后慢慢推门走进去'
  const broken = (origin) => [
    ...Array.from({ length: 6 }, (_, index) => [`v${index}`, 'video', `${LONG} ${index + 1}`, `${origin}/video${index}.mp4`, true]),
    ['orphan', 'video', '来源已删的那段', `${origin}/orphan.mp4`, false],
    ['lost', 'video', '车站', local('deleted.mp4'), true],
    ['music', 'audio', '配乐', `${origin}/music.m4a`, true],
  ]
  /** 第几段从第几秒开始，写成句子里的整秒。 */
  const time = (index) => { const seconds = Math.floor(index * CLIP_FRAMES / FPS); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` }
  // 同一个原因只说一遍，按先后列：配乐从头开始，排在第一段后面。
  // 完整名字的前十字含镜号和分隔符，英文恰好占满十字。孤段和配乐仍只报名。
  const expired = (locale) => {
    const clips = Array.from({ length: 6 }, (_, index) => [
      time(index), `${shotLabel(locale, index + 1)} · ${locale === 'zh-CN' ? '雨夜书' : ''}…门走进去 ${index + 1}`,
    ])
    clips.splice(1, 0, ['0:00', '配乐'])
    return [...clips, [time(6), '来源已删的那段']]
  }
  const says = {
    'zh-CN': [
      `${expired('zh-CN').map(([at, name]) => `${at} 处的「${name}」`).join('、')}的素材链接已失效，这次没有开始。重新生成或在时间轴换掉，再来一次。`,
      `${time(7)} 处的「${shotLabel('zh-CN', 7)} · 车站」的视频文件在本机找不到了，这次没有开始。到画布重新生成或换掉，再来一次。`,
    ],
    en: [
      `${expired('en').map(([at, name]) => `"${name}" at ${at}`).join(', ')}: the media link has expired, so this didn't start. Regenerate or replace on the timeline, then try again.`,
      `"${shotLabel('en', 7)} · 车站" at ${time(7)}: the video file is no longer on this computer, so this didn't start. Regenerate or replace on the canvas, then try again.`,
    ],
  }
  for (const locale of ['zh-CN', 'en']) {
    await scene(`dead-${locale}`, { locale, whileOpening: 404, clips: broken }, async ({ win, exportFilm, films, jobs, said, shot }) => {
      await exportFilm()
      const lines = await said()
      check(says[locale].every((line) => lines.includes(line)) && lines.length === says[locale].length, `${locale}：一次点名全部，每行说清哪几段、为什么、去哪改`, lines)
      check(films().length === 0 && jobs().length === 0, `${locale}：没有半截成片，也没建任务`, { films: films(), jobs: jobs() })
      // 平常窗口和最小窗口，每一行都要看得见，不用滚。
      const seen = () => win().locator('[data-preview-export-error]').first().evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        const text = el.firstElementChild
        return { inside: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, needs: text.scrollHeight, shows: text.clientHeight }
      })
      const allSeen = async (label) => {
        const got = await seen()
        check(got.inside && got.needs <= got.shows, `${locale}：${label}里每一行都看得见`, got)
      }
      await allSeen('平常窗口')
      await shot('named')
      await win().setViewportSize({ width: MIN.minWidth, height: MIN.minHeight })
      await allSeen('最小窗口')
      await shot('named-narrow')
    })
  }

  // 链接一问就 404 或 503：报错赶在预览那一页放出来之前。链接失效得慢的话，这条看不出问题。
  const cannotPlay = {
    'cannot-play-zh-CN': '视频链接已失效，播不了。重新生成或换掉。',
    'cannot-play-en': "This clip: the video link has expired, so it can't play. Regenerate or replace it.",
    'cannot-reach-zh-CN': '视频链接现在连不上，播不了。检查网络，再播一次。',
    'cannot-reach-en': "This clip: can't reach the video link right now, so it can't play. Check your network, then play it again.",
  }
  for (const [name, sentence] of Object.entries(cannotPlay)) {
    const expired = name.startsWith('cannot-play')
    await scene(name, { locale: name.endsWith('en') ? 'en' : 'zh-CN', whileOpening: expired ? 404 : 503, clips: webFilm }, async ({ win, web, taken, shot }) => {
      const says = async (where, selector) => {
        const place = win().locator(selector).filter({ hasText: sentence }).first()
        const seen = await place.waitFor({ timeout: stationTimeout({ operations: 1 }) }).then(() => true, () => false)
        check(seen, `${where}说清了为什么播不了`, await win().locator(selector).allInnerTexts())
        return place
      }
      await says('打开后切到预览，时间轴预览', '.workbench-preview-player__media-error')
      await shot('timeline-preview')
      await switchWorkspace(win(), 'generation')
      await win().locator('[data-timeline-strip]').click()
      await win().locator('.workbench-timeline-minipreview__pill').click()
      const mini = await says('右下角小预览', '.workbench-timeline-minipreview')
      // 小预览只有巴掌大：整句都得落在画面那一块里，不许被切掉。
      const room = await mini.getByText(sentence).evaluate((text) => {
        const box = text.parentElement.parentElement.getBoundingClientRect(), words = text.getBoundingClientRect()
        return { above: words.top - box.top, below: box.bottom - words.bottom, left: words.left - box.left, right: box.right - words.right, wide: text.scrollWidth <= text.clientWidth || text.clientWidth === 0 }
      })
      check(Object.values(room).every((side) => side === true || side >= 0), '小预览里整句放得下', room)
      const tries = () => taken.filter((url) => url === '/video.mp4').length
      await says('切回画布，视频节点', '[data-node-id="n-video"]')
      check(tries() === 1, '切来切去只在打开时取过一次', taken)
      await win().locator('[data-node-id="n-video"]').first().click()
      if (!expired) await until('连不上的，人点了一下节点才再试一次', () => tries() === 2)
      await says('点过以后，视频节点', '[data-node-id="n-video"]')
      await shot('canvas-and-mini-preview')
      check(tries() === (expired ? 1 : 2), expired ? '链接已失效的，点了也不白取' : '连不上的，点一下只多试一次', taken)
      if (expired) return
      web(200)
      await mini.getByText(sentence).click({ force: true })
      const player = win().locator('.workbench-timeline-minipreview video').first()
      await win().waitForFunction((el) => el.src.startsWith('nomi-local:') && el.readyState >= 2, await player.elementHandle(), { timeout: stationTimeout({ operations: 2 }) })
      check(taken.join() === '/video.mp4', '网络好了，人点一下：存一次就放得出', taken)
    })
  }
  console.log(`\n✅ 网页片段导出走查通过（${passedChecks()} 项断言）\n   截图：${outDir}`)
} finally {
  finish()
}
