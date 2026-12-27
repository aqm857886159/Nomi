// 老版本的新手引导在用户机器上留下一个「示例：修好一个小机器人」。引导换成了随包片子，这个项目是他的，照样要打得开、图都在。
import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { seedOldUserData } from '../../tests/world'
import type { GenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { registerOnboardingDemoAssetSourceDir } from '../onboarding/demoAssetSource'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { createProject, readProjectAsync } from './repository'

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.26.0', on: () => undefined },
}))

const SHIPPED = path.resolve('resources/onboarding-demo')

it('0.18.0 留下的示例项目打得开，11 张图都在盘上、和原图一样', async () => {
  dirs.root = makeTempDir('nomi-robot-example-')
  vi.stubEnv('NOMI_SETTINGS_DIR', path.join(dirs.root, 'settings'))
  vi.stubEnv('NOMI_PROJECTS_DIR', path.join(dirs.root, 'projects'))
  registerOnboardingDemoAssetSourceDir(() => SHIPPED)
  try {
    seedOldUserData('projects/v0.18.0-robot-example', { rootDir: dirs.root })
    const folder = path.join(dirs.root, 'old-user/userData/Nomi Projects/robot-example')
    await openWorkspaceFolder({ rootPath: folder, initialize: false }, { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root })
    const { id } = JSON.parse(fs.readFileSync(path.join(folder, '.nomi/project.json'), 'utf8')) as { id: string }
    const record = await readProjectAsync(id) as { name: string; payload: { generationCanvas: GenerationCanvasSnapshot } }
    expect(record.name).toBe('示例：修好一个小机器人')

    const urls = record.payload.generationCanvas.nodes.flatMap((node) => node.result?.url ?? [])
    expect(urls).toHaveLength(11)
    const local = `nomi-local://asset/${encodeURIComponent(id)}/`
    for (const url of urls) {
      expect(url.startsWith(local), url).toBe(true)
      const file = path.join(folder, ...decodeURIComponent(url.slice(local.length)).split('/'))
      expect(fs.readFileSync(file).equals(fs.readFileSync(path.join(SHIPPED, path.basename(file)))), url).toBe(true)
    }
  } finally {
    registerOnboardingDemoAssetSourceDir(null)
    vi.unstubAllEnvs()
  }
})
