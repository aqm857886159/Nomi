import { LOCAL_EDIT_ANNOTATIONS } from '../shared/agentCapabilities/modelFacingTools'
/** Generic project-session MCP surface. It is deliberately outside generation rollout policy. */
export const MCP_PROJECT_SESSION_TOOL = Object.freeze({
  name: 'nomi_session_open',
  annotations: LOCAL_EDIT_ANNOTATIONS,
  title: '打开项目安全会话',
  description: 'Open a leased project session for this connection.',
  inputSchema: Object.freeze({
    type: 'object',
    properties: Object.freeze({
      projectSelectionHandle: Object.freeze({ type: 'string', maxLength: 200, description: 'From nomi_read(projects).' }),
      bootstrap: Object.freeze({
        type: 'object',
        properties: Object.freeze({
          mode: Object.freeze({ type: 'string', enum: Object.freeze(['current_project']) }),
        }),
        additionalProperties: false,
      }),
    }),
    additionalProperties: false,
  }),
  method: 'nomi_session_open',
  build: (args: Record<string, unknown>) => ({
    ...(typeof args.projectSelectionHandle === 'string'
      ? { projectSelectionHandle: args.projectSelectionHandle }
      : {}),
    ...(args.bootstrap !== undefined ? { bootstrap: args.bootstrap } : {}),
  }),
})
