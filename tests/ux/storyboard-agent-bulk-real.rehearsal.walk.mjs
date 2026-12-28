import assert from 'node:assert/strict'
import { require as tsxRequire } from 'tsx/cjs/api'
import { createRuntimeWalk, toolNames } from './agent-runtime-walk-support.mjs'
import { FIXTURE_IMAGE_MODEL_LABEL, FIXTURE_TEXT_MODEL_LABEL } from './agent-runtime-fixture.mjs'
import { runStoryboardAgentBulk } from './_storyboardAgentBulkSteps.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { operationIdOf, toolResultText } from './full-walk/brain.mjs'

const { seenFirstText, showFirst } = tsxRequire('../../electron/shared/agentCapabilities/seenWrite.ts', import.meta.url)
const shownFirst = seenFirstText(showFirst(''))
const selectedIndex = new Map()
const walk = await createRuntimeWalk('storyboard-agent-bulk-rehearsal', { generationProvider: 'apimart' })
let design
let shotIds
walk.fixture.respond({
  label: 'storyboard bulk edit rehearsal',
  match: body => Boolean(design) && toolNames(body).includes('update_shots'),
  reply: body => {
    for (const [index, shotId] of shotIds.entries()) {
      const first = `storyboard-bulk-edit-${shotId}`
      // A first view of fields the assistant hasn't seen is a successful read, not a write.
      // Only that reply invites one more call, with a new id and the same selected shot.
      const id = toolResultText(body, first)?.includes(shownFirst) ? `${first}-after-read` : first
      const result = toolResultText(body, id)
      if (result === null && !selectedIndex.has(id)) {
        selectedIndex.set(id, index)
        return { type: 'tool', id, name: 'update_shots', args: {
          operationId: design.id,
          items: [{ shotId, media: 'video', model: 'doubao-seedance-2.0@apimart', aspectRatio: '9:16' }],
        } }
      }
      if (operationIdOf(result) !== design.id) return { type: 'text', text: '未确认保存到原方案，已停止修改。' }
    }
    return { type: 'text', text: '已修改选中的镜头，未请求生成。' }
  },
})
let failure
try {
  await runStoryboardAgentBulk({
    walk,
    modelLabels: () => ({ brainLabel: FIXTURE_TEXT_MODEL_LABEL, imageLabel: FIXTURE_IMAGE_MODEL_LABEL }),
    beforeSend: input => { design = input.design; shotIds = input.shotIds },
  })
} catch (error) { failure = error; process.exitCode = 1 }
finally {
  await walk.finish(failure, {
    unscriptedFixture: true,
    collect() {
      const { projectRoot } = walk.report
      const acknowledgements = projectRoot ? readLaneTranscripts(projectRoot).flatMap(laneMessages)
        .filter(message => message.role === 'toolResult' && message.toolName === 'update_shots') : []
      walk.report.editReceipts = {
        results: acknowledgements.map(message => ({
          selectedIndex: selectedIndex.get(message.toolCallId),
          seenFirst: Boolean(seenFirstText(message.details)),
          originalSaved: operationIdOf(message.content) === design.id,
          isError: message.isError,
          failureCode: message.details?.failure?.code,
        })),
        images: walk.fixture.images.length, videos: walk.fixture.videos.length,
      }
      if (!failure) {
        const { results, images, videos } = walk.report.editReceipts
        assert.ok(results.every(row => row.selectedIndex !== undefined && !row.isError && !row.failureCode
          && row.seenFirst !== row.originalSaved), 'Each response must show the current fields or save the original plan')
        assert.deepEqual(results.filter(row => row.originalSaved).map(row => row.selectedIndex),
          [0, 1, 2], 'One saved edit on the original plan for each selected shot')
        assert.deepEqual([images, videos], [0, 0], 'No generation during the edits or on close')
      }
    },
  })
}
