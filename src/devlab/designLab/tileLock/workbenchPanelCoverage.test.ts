import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ENFORCED_WORKBENCH_DIRS,
  missingWorkbenchPanels,
  scanWorkbenchPanelCoverage,
} from './workbenchPanelCoverage.testkit'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

describe('每一页都有格：页面直接挂的面板组件必须有样张格', () => {
  it('合成夹具：有样张格引用就绿，没有任何一格用到就红（无豁免名单）', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-panel-cov-'))
    try {
      const write = (rel: string, content: string) => {
        const full = path.join(tmp, rel)
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, content, 'utf8')
      }
      write('src/workbench/preview/PreviewWorkspace.tsx', [
        "import CoveredPanel from './CoveredPanel'",
        "import MissingPanel from './MissingPanel'",
        'export default () => [CoveredPanel, MissingPanel]',
      ].join('\n'))
      write('src/workbench/preview/CoveredPanel.tsx', 'export default () => null\n')
      write('src/workbench/preview/MissingPanel.tsx', 'export default () => null\n')
      write('src/devlab/designLab/labScreens.ts', "import './editing/states/01-demo'\n")
      write('src/devlab/designLab/editing/states/01-demo.tsx', "import CoveredPanel from '../../../../workbench/preview/CoveredPanel'\nexport const S = CoveredPanel\n")

      const entries = scanWorkbenchPanelCoverage(tmp)
      const missing = missingWorkbenchPanels(entries, ['src/workbench/preview/'])
      expect(missing.map((e) => e.component)).toEqual(['src/workbench/preview/MissingPanel.tsx'])

      // 补进样张格后立即转绿
      write('src/devlab/designLab/editing/states/01-demo.tsx', [
        "import CoveredPanel from '../../../../workbench/preview/CoveredPanel'",
        "import MissingPanel from '../../../../workbench/preview/MissingPanel'",
        'export const S = [CoveredPanel, MissingPanel]',
      ].join('\n'))
      expect(missingWorkbenchPanels(scanWorkbenchPanelCoverage(tmp), ['src/workbench/preview/'])).toEqual([])
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it(`真实仓库：${ENFORCED_WORKBENCH_DIRS.join('、')} 下被页面直接挂的面板组件都必须进样张页`, () => {
    const entries = scanWorkbenchPanelCoverage(REPO_ROOT)
    const missing = missingWorkbenchPanels(entries, ENFORCED_WORKBENCH_DIRS)
    expect(
      missing.map((entry) => `${entry.component}（挂载处：${entry.hosts.join('、')}）`),
      '以下页面直接挂的面板组件还没有任何样张格用到它（不建豁免名单，请先写进 design-lab.html 并锁格）',
    ).toEqual([])
  })
})
