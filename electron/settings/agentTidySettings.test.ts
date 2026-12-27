// 目标：他选的「装到多少自动整理」下次打开还在；文件坏了、旧版没有这个文件，都照 80% 来，不能变成不整理。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildWorld, damageWorldFile } from '../../tests/world'
import { readAgentTidyAt, writeAgentTidyAt } from './agentTidySettings'
import { SETTINGS_ROOT_ENV } from './settingsRoot'

let root = ''
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-agent-tidy-'))
  vi.stubEnv(SETTINGS_ROOT_ENV, root)
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

it('没选过是 80%；选了什么，下次读到就是什么', () => {
  expect(readAgentTidyAt()).toBe(80)
  for (const at of ['off', 90, 80] as const) {
    writeAgentTidyAt(at)
    expect(readAgentTidyAt()).toBe(at)
  }
})

it.each(['truncate', 'invalid-json', 'empty'] as const)('存坏了（%s）：回到 80%%，之后还能重新选', (kind) => {
  writeAgentTidyAt('off')
  damageWorldFile(buildWorld({ builtinSeeds: false, projects: [], settingsDir: root }), 'agent-tidy.json', kind)
  expect(readAgentTidyAt()).toBe(80)
  writeAgentTidyAt(90)
  expect(readAgentTidyAt()).toBe(90)
})

it('存着认不出的数：回到 80%', () => {
  writeAgentTidyAt(55 as never)
  expect(readAgentTidyAt()).toBe(80)
})
