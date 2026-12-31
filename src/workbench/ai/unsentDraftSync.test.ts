// 从界面到盘上再回到界面整条走一遍：一个字段不少，按过发送的那句不自己发，没传完的附件说明白。
import fs from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { openLaneUnsentStore, parseLaneUnsentClient } from '../../../electron/agentLane/laneUnsentStore'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { useWorkbenchStore } from '../workbenchStore'
import { startUnsentSync } from './unsentDraftSync'

const here = { laneName: 'main', sessionId: 'session-1' }

it('输入框、「未发送」列表原样回来；上次按过发送的那句只摆着', async () => {
  const projectDir = makeTempDir('unsent-sync-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  fs.mkdirSync(join(projectDir, '.nomi'))
  const tagged = '把 @[asset:nomi%3Acanvas%2Fshot-3] 调亮一点'
  const composer = { projectAgentDraft: tagged, projectAgentDraftDisplayText: '把 第三镜 调亮一点',
    creationActiveSkill: { key: 'writer', contentHash: 'hash' }, projectAgentDraftIntent: null,
    projectAgentReferences: [{ kind: 'asset', assetId: 'a', version: 1 }] }
  useWorkbenchStore.setState({ ...composer, selectedLibraryPrompt: null,
    projectAgentAttachments: [{ id: 'f', name: '海边.png', status: 'uploading', previewUrl: 'blob:gone' }],
    projectAgentRecoveredDrafts: [{ id: 'held', projectUuid: 'p', conversation: here, text: '等连上模型的那句', displayText: null,
      skill: null, template: null, attachments: [], references: [], intent: null, awaitingModel: 'words' }] } as never)

  const writer = openLaneUnsentStore(projectDir)
  startUnsentSync('p', { here, composer: null, drafts: [], returned: [] }, client => writer.saveClient(parseLaneUnsentClient(client)))()
  await writer.flush()
  useWorkbenchStore.setState({ projectAgentDraft: '', projectAgentDraftDisplayText: null, creationActiveSkill: null,
    projectAgentReferences: [], projectAgentAttachments: [], projectAgentRecoveredDrafts: [] })

  const reader = openLaneUnsentStore(projectDir)
  startUnsentSync('p', { here, ...reader.load(), returned: [] }, () => undefined)()
  const state = useWorkbenchStore.getState()
  expect(state).toMatchObject(composer)
  expect(state.projectAgentAttachments).toMatchObject([{ id: 'f', status: 'error' }])
  expect(state.projectAgentAttachments[0]!.previewUrl).toBeUndefined()
  expect(state.projectAgentRecoveredDrafts).toMatchObject([{ id: 'held', text: '等连上模型的那句', projectUuid: 'p' }])
  expect(state.projectAgentRecoveredDrafts[0]!.awaitingModel).toBeUndefined()

  // 同一个窗口里重开会再交一遍：列表不能摆成两份。
  const again = { here, composer: null, drafts: reader.load().drafts, returned: [{ conversation: here, input: { entryId: 'queued-1', text: '排着的那句' } }] }
  startUnsentSync('p', again, () => undefined)()
  startUnsentSync('p', again, () => undefined)()
  expect(useWorkbenchStore.getState().projectAgentRecoveredDrafts.map(draft => draft.id)).toEqual(['held', 'queued-1'])
})
