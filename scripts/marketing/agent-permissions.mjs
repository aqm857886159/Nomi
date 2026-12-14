import { enAgentPanelV4, enIrreversibleApproval, zhAgentPanelV4, zhIrreversibleApproval } from '../../src/i18n/locales/agentPanelV4.ts'

export const agentPermissions = {
  'zh-CN': {
    ...zhAgentPanelV4.permission,
    defaultLabel: `${zhAgentPanelV4.permission.request}（默认）`,
    requestWhy: zhAgentPanelV4.permissionWhy.request,
    directWhy: `${zhAgentPanelV4.permissionWhy.direct}${zhIrreversibleApproval}。`,
  },
  en: {
    ...enAgentPanelV4.permission,
    defaultLabel: `${enAgentPanelV4.permission.request} (default)`,
    requestWhy: enAgentPanelV4.permissionWhy.request,
    directWhy: `${enAgentPanelV4.permissionWhy.direct} In this mode, ${enIrreversibleApproval}.`,
  },
}
