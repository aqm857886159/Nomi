import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')

describe('manual onboarding certification boundary', () => {
  it('never enables an HTTP vendor while saving a credential', () => {
    for (const file of [
      'src/ui/onboarding/KnownVendorKeyConnectPage.tsx',
      'src/ui/onboarding/VendorOnboardCard.tsx',
      'src/ui/onboarding/CustomVendorManage.tsx',
    ]) {
      const source = read(file)
      expect(source).toContain('upsertVendorApiKey')
      expect(source).toContain('enabled: false')
      expect(source).not.toMatch(/upsertVendorApiKey\([\s\S]{0,180}enabled:\s*true/)
    }
  })

  it('creates ComfyUI instances as disabled candidates and routes workflow import to handoff', () => {
    const add = read('src/ui/onboarding/AddComfyuiInstanceButton.tsx')
    const card = read('src/ui/onboarding/ComfyuiLocalCard.tsx')
    const templateLibrary = read('src/ui/onboarding/ComfyuiTemplateLibrary.tsx')
    const presetSection = read('src/ui/onboarding/ComfyuiPresetSection.tsx')
    expect(add).toContain('enabled: false')
    expect(add).not.toMatch(/upsertVendor\([\s\S]{0,220}enabled:\s*true/)
    expect(card).toContain('<ComfyuiWorkflowImportPanel')
    expect(card).toContain('onVerificationRequested={onVerificationRequested}')
    expect(read('src/ui/onboarding/comfyuiVerification.ts')).toContain('integrationSessionPrepareComfy')
    for (const source of [templateLibrary, presetSection]) {
      expect(source).toContain('prepareComfyVerification(')
      expect(source).toContain('onVerificationRequested?.(prepared)')
      expect(source).not.toContain('importComfyWorkflow(')
    }
  })

  it('exits failed self-check by acknowledging only and routing back to the originating settings', () => {
    const panel = read('src/ui/onboarding/IntegrationSelfCheckPanel.tsx')
    const drawer = read('src/ui/onboarding/OnboardingDrawer.tsx')
    const card = read('src/ui/onboarding/ComfyuiLocalCard.tsx')
    const editor = read('src/ui/onboarding/workflowPage/ComfyuiWorkflowSettingsPage.tsx')
    expect(panel).toMatch(/<ModelSettingsPageSurface\s+page="selfCheck"/)
    const back = panel.slice(panel.indexOf('async function backToSettings'), panel.indexOf('<ModelSettingsPageSurface'))
    expect(back).toMatch(/await .*integrationHandoffAck.*handoff.requestId[\s\S]*onBack\(/)
    expect(drawer).toContain('onBack={leaveIntegrationSelfCheck}')
    const leave = drawer.slice(drawer.indexOf('const leaveIntegrationSelfCheck'), drawer.indexOf('const [selectedVariants,'))
    expect(leave).toContain('item.requestId !== requestId')
    expect(leave).toContain('resolveSelfCheckBackNavigation(')
    for (const section of [back, leave]) {
      expect(section).not.toMatch(/importComfyWorkflow|integrationSession|httpCertification|startSelfCheck|onDone\(/)
    }
    expect(editor).toContain('onVerificationRequested(prepared)')
    expect(drawer).toContain('onVerificationRequested={openVerificationHandoff}')
    expect(drawer).toContain('initialWorkflowModelKey={workflowModelKey}')
    expect(drawer).toContain('initialWorkflowRequestId={workflowRequestId}')
    expect(card).toContain('setWorkflowPageKey(initialWorkflowModelKey)')
  })
})
