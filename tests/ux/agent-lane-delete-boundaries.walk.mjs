#!/usr/bin/env node
// 删掉一段对话后还能撤销的那几秒里，退出应用、关窗口、换项目，三种走法都不许把删了的对话留回来，也不许误删别的。
import { walkLaneDeleteBoundary } from './_laneDeleteBoundary.mjs'

for (const boundary of ['app-quit', 'window-close', 'workspace-switch']) await walkLaneDeleteBoundary(boundary)
