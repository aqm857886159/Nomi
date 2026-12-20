#!/usr/bin/env node
// 生成到一半离开 5 分钟再回来（用户原话「然后我就去忙去了，回来一看还是卡的」）：窗口真藏起来，主进程和渲染进程的时钟一起拨过 301 秒。
import { runLockExitRehearsal } from './_generationLockExitRehearsal.mjs'
import { awayAndBackJourney } from './_generationAwayAndBack.mjs'
await runLockExitRehearsal(process.env.NOMI_LOCK_EXIT_LOCALE || 'zh-CN', async function awayAndBack(input) { return awayAndBackJourney(input) }, { walkClock: true })
