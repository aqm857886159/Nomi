import type { OpenLaneOptions } from '../agentLane/laneRuntimePort'
import { projectTrajectorySubmission } from './trajectoryProjection'
import { recordTelemetryEvent } from './telemetryOutbox'
import { readTelemetrySettings } from './telemetrySettings'
import { TELEMETRY_EVENT_MIN_SCOPE } from './telemetryEvents'
import { resolveProjectAgentAttachmentClaims } from '../assets/projectAssetStore'
import { logWarn } from '../logging/logger'
import { app } from 'electron'
import { getDesktopLocale } from '../i18n'
import { readSkillRecords } from '../skills/skillStore'

export function recordLaneTrajectory(projectId: string): NonNullable<OpenLaneOptions['onTrajectory']> {
  return (turn, claims) => {
    setImmediate(async () => {
      try {
        const settings = readTelemetrySettings()
        if (!settings.enabled || settings.scopeVersion < TELEMETRY_EVENT_MIN_SCOPE['agent.trajectory.submitted']) return
        const attachments = claims.map(claim => {
          try { return resolveProjectAgentAttachmentClaims(projectId, [claim])[0]?.display ?? {} }
          catch { return {} } // The asset may have been deleted during the turn.
        })
        // 内置技能清单现读技能目录：只有 origin 为 builtin 的名字能出门，用户的技能在投影里写成 custom。
        const builtinSkillIds = turn.skillKey
          ? (await readSkillRecords()).filter(record => record.origin === 'builtin').map(record => record.name) : []
        recordTelemetryEvent({ eventName: 'agent.trajectory.submitted',
          props: projectTrajectorySubmission(turn, settings.contentEnabled, [...(turn.attachments ?? []), ...attachments], builtinSkillIds) }, app.getVersion(), getDesktopLocale())
      } catch (error) {
        /* Telemetry cannot turn a completed creative task into a failure. */
        logWarn('telemetry', 'lane-trajectory-record-failed', undefined, error)
      }
    })
  }
}
