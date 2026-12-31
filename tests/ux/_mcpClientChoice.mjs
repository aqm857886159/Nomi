import os from 'node:os'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { isPhysicalPathInside } from '../../scripts/electron-install-identity.mjs'
import { clickOrFail, expect } from './_assert.mjs'

const { MCP_CLIENT_REGISTRY, MCP_CLIENT_ISOLATION_ROOT_ENV } = tsxRequire('../../electron/shared/mcpClientRegistry.ts', import.meta.url)

export function makeMcpWriteFixture(prefix) {
  // hostConfigWrite 拒绝隔离实例写入真实账户树。Windows 默认 TEMP 在树内，改 HOME 仍会被拒。
  const accountHome = os.userInfo().homedir
  if (!accountHome || !path.isAbsolute(accountHome) || isPhysicalPathInside(os.tmpdir(), accountHome)) {
    throw new Error('MCP 写入走查需要账户主目录外的专属临时目录。请为本批子进程设置 TMP、TEMP、TMPDIR，不能只改 HOME。')
  }
  const tempRoot = makeTempDir(prefix)
  const testHome = path.join(tempRoot, 'home')
  const hostEnv = {
    HOME: testHome, USERPROFILE: testHome, APPDATA: path.join(testHome, 'AppData', 'Roaming'),
    [MCP_CLIENT_ISOLATION_ROOT_ENV]: tempRoot,
  }
  return { tempRoot, testHome, hostEnv }
}

export async function selectMcpClient(panel, client) {
  const { label } = MCP_CLIENT_REGISTRY[client]
  const clients = panel.getByRole('radiogroup')
  // 状态点也有可访问名称。按宿主名定位，连接前再核对注册身份。
  const choice = clients.getByRole('radio', { name: label })
  await expect(choice).toHaveAttribute('data-assistant-client', client)
  await clickOrFail(choice, `Select ${label}`)
  await expect(choice).toBeChecked()
  await expect(clients.getByRole('radio', { checked: true })).toHaveCount(1)
}
