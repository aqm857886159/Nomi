import type { OpenLaneOptions } from '../agentLane/laneRuntimePort'
import { projectTrajectorySubmission } from './trajectoryProjection'
import { recordTelemetryEvent } from './telemetryOutbox'
import { readTelemetrySettings } from './telemetrySettings'
import { TELEMETRY_EVENT_MIN_SCOPE } from './telemetryEvents'
import { resolveProjectAgentAttachmentClaims } from '../assets/projectAssetStore'
import { logWarn } from '../logging/logger'
import { app } from 'electron'
import { getDesktopLocale } from '../i18n'

export function recordLaneTrajectory(projectId: string): NonNullable<OpenLaneOptions['onTrajectory']> {
  return (turn, claims) => {
    setImmediate(() => {
      try {
        const settings = readTelemetrySettings()
        if (!settings.enabled || settings.scopeVersion < TELEMETRY_EVENT_MIN_SCOPE['agent.trajectory.submitted']) return
        const attachments = claims.map(claim => {
          try { return resolveProjectAgentAttachmentClaims(projectId, [claim])[0]?.display ?? {} }
          catch { return {} } // The asset may have been deleted during the turn.
        })
        recordTelemetryEvent({ eventName: 'agent.trajectory.submitted',
          props: projectTrajectorySubmission(turn, settings.contentEnabled, [...(turn.attachments ?? []), ...attachments]) }, app.getVersion(), getDesktopLocale())
      } catch (error) {
        /* Telemetry cannot turn a completed creative task into a failure. */
        logWarn('telemetry', 'lane-trajectory-record-failed', undefined, error)
      }
    })
  }
}
