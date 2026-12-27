// 目标：他选的「装到多少自动整理」下次打开还在；文件坏了、旧版没有这个文件，都照 80% 来，不能变成不整理。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readAgentTidyAt, writeAgentTidyAt } from './agentTidySettings'

vi.mock('./settingsRoot', () => ({ getSettingsRoot: () => root }))
let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-agent-tidy-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

it('没选过是 80%；选了什么，下次读到就是什么', () => {
  expect(readAgentTidyAt()).toBe(80)
  for (const at of ['off', 90, 80] as const) {
    writeAgentTidyAt(at)
    expect(readAgentTidyAt()).toBe(at)
  }
})

it('存坏了、存着认不出的数：回到 80%', () => {
  writeAgentTidyAt('off')
  const [file] = fs.readdirSync(root)
  for (const broken of ['{', '[]', fs.readFileSync(path.join(root, file), 'utf8').replace('"off"', '55')]) {
    fs.writeFileSync(path.join(root, file), broken)
    expect(readAgentTidyAt()).toBe(80)
  }
})
