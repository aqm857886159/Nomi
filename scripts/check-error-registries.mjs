// O-loop S1. Registry-map §2 lists protocol vocabularies that may still be declared locally.
// Match declarations (including private ones), not imports, consumers or comments.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { gitRefSource, isScannableSource, parseSource } from './concept-owners-scan.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'

const owner = 'electron/shared/observability/errorTaxonomy.ts'
const domains = 'electron/shared/observability/errorTaxonomyDomains.ts'
const taxonomyFiles = new Set([owner, domains])
const publicIdentityTypes = new Set(['NomiProblemClass', 'NomiProblemCode', 'NomiErrorCode'])
const retired = new Set([
  'electron/shared/generationFailure.ts', 'electron/shared/generationFailureKinds.ts',
  'src/workbench/ai/agentFailureDiagnostics.ts',
])
const invocation = 'electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts'
const surface = 'electron/shared/surfacePortBinding.ts'

// Exceptions are exact (module, declaration) pairs. Another registry next to a protocol is still an error.
const protocols = {
  'src/workbench/generationCanvas/videoDepth/workerProtocol.ts': ['VideoDepthWorkerErrorCode'],
  [surface]: ['SurfacePortWireErrorCode', 'SURFACE_PORT_WIRE_ERROR_CODES', 'SURFACE_PORT_WIRE_ERROR_CODE_LIST',
    'CapabilityTransportVerificationErrorCode', 'CAPABILITY_TRANSPORT_VERIFICATION_ERROR_CODE_LIST',
    'CapabilityTransportPublicErrorCode', 'CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES'],
  'electron/export/ffmpegGraphPrimitives.ts': ['FfmpegFiltergraphErrorCode'],
  'electron/capabilityCore/rpcError.ts': ['RpcPolicyErrorCode', 'RpcProjectSessionErrorCode', 'RpcPublicErrorCode'],
  'electron/shared/integrationContract.ts': ['INTEGRATION_ERROR_CODES', 'IntegrationErrorCode'],
  'src/ui/onboarding/capabilityContractDraft.ts': ['CapabilityDraftErrorCode'],
  'electron/shared/updateReminder.ts': ['UpdaterErrorReason'],
  'electron/shared/vendorFailure.ts': ['VendorErrorCategory'],
  'electron/logging/diskSafeFailure.ts': ['VendorFailureCategory', 'VENDOR_FAILURE_CATEGORIES'],
  'electron/configFileStore.ts': ['ConfigReadFailureReason'],

  // Rows 21–22, plus the private outbound whitelist, remain on the Slice 2 wire.
  'electron/telemetry/telemetryEvents.ts': ['UpdateFailureReason'],
  'electron/shared/contracts/telemetry.ts': ['OnboardingFailReason', 'ONBOARDING_FAIL_REASONS', 'AgentFaultCategory',
    'AGENT_FAULT_CATEGORIES', 'ExportFailureReason', 'EXPORT_FAILURE_REASONS', 'GenerationLocalRefusal', 'GENERATION_LOCAL_REFUSALS'],
  'electron/telemetry/trajectoryProjection.ts': ['CLOSED_OUTBOUND_ERROR_KINDS'],

  // Private transport/admission protocols and rendering subsets beyond the map's exported-symbol scan.
  'electron/downloads/verifiedAssetCache.ts': ['VerifiedDownloadErrorCode'],
  'electron/capabilityCore/mcpHttpBridge.ts': ['FailureKind'],
  'electron/capabilityCore/capabilityExecutorRegistry.ts': ['CapabilityExecutionErrorCode'],
  'electron/shared/agentCapabilities/canvasWriteEvidence.ts': ['CanvasWriteEvidenceErrorCode'],
  'electron/capabilityCore/canvasReadTransportAdapters.ts': ['PUBLIC_FAILURE_CODES'],
  'electron/capabilityCore/canvasWriteTransportAdapters.ts': ['PUBLIC_FAILURE_CODES'],
  'electron/capabilityCore/phase4SurfaceTransportAdapters.ts': ['PUBLIC_FAILURE_CODES'],
  'electron/capabilityCore/skillWriteTransportAdapters.ts': ['PUBLIC_FAILURE_CODES'],
  'electron/capabilityCore/timelineTransportAdapters.ts': ['PUBLIC_FAILURE_CODES'],
  'electron/capabilityCore/generationTransportAdapters.ts': ['GENERATION_PUBLIC_FAILURE_CODES'],
  'src/workbench/project/projectOperationFailureText.ts': ['ProjectFailureReason'],
  'src/workbench/ai/lane/laneToolFailureText.ts': ['AGENT_TOOL_FAILURE_CODES'],
}

const namedRegistry = /(?:Error|Failure|Problem|Rejection)(?:Codes?|Kinds?|Categor(?:y|ies)|Reasons?|Types?|Class(?:es)?)$|(?:ERROR|FAILURE|PROBLEM|REJECTION)_(?:CODES|KINDS|CATEGORIES|REASONS|TYPES|CLASSES|CODE_LIST)$/
const additionalNames = new Set(['ONBOARDING_FAIL_REASONS', 'OnboardingFailReason', 'AgentFaultCategory', 'AGENT_FAULT_CATEGORIES',
  'GenerationLocalRefusal', 'GENERATION_LOCAL_REFUSALS', 'POLICY_CODES'])

const rawTextNames = new Set(['message', 'raw', 'displayRaw', 'fullDisplayRaw', 'providerMessage', 'upstreamMsg'])
const textMethods = new Set(['includes', 'indexOf', 'startsWith', 'endsWith', 'search', 'match', 'matchAll', 'split', 'replace', 'replaceAll'])
function isRawText(node) {
  if (ts.isIdentifier(node)) return rawTextNames.has(node.text)
  if (ts.isPropertyAccessExpression(node)) return rawTextNames.has(node.name.text)
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && rawTextNames.has(node.argumentExpression.text)
}
function readsRawText(node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    return textMethods.has(node.expression.name.text) && isRawText(node.expression.expression)
  }
  if (ts.isSwitchStatement(node)) return isRawText(node.expression)
  return ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) && (isRawText(node.left) || isRawText(node.right))
}

export function registryProblems(file, text) {
  if (retired.has(file)) return [`${file}: retired error owner still exists`]
  if (!taxonomyFiles.has(file) && !/(?:Error|Failure|Problem|Rejection)(?:Code|Kind|Categor|Reason|Type|Class)|_(?:CODES|KINDS|CATEGORIES|REASONS|TYPES|CLASSES|CODE_LIST)|OnboardingFailReason|AgentFaultCategory|GenerationLocalRefusal|TOOL_ERROR_HINT/.test(text)) return []
  const source = parseSource(file, text)
  const problems = []
  function report(node, why) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    problems.push(`${file}:${line + 1}: ${why}`)
  }
  function visit(node) {
    if (taxonomyFiles.has(file)) {
      if (readsRawText(node) || node.kind === ts.SyntaxKind.RegularExpressionLiteral ||
          ((ts.isCallExpression(node) || ts.isNewExpression(node)) && node.expression.getText(source) === 'RegExp')) {
        report(node, 'the taxonomy must project structured facts; text matching belongs at the evidence boundary')
      }
    }
    if ((ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isInterfaceDeclaration(node) ||
        ts.isVariableDeclaration(node)) && ts.isIdentifier(node.name)) {
      const name = node.name.text
      if (file === invocation && name === 'CapabilityInvocationErrorCode') {
        if (!(ts.isTypeAliasDeclaration(node) && ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(source) === 'Extract' &&
            node.type.typeArguments?.[0]?.getText(source) === 'CapabilityTransportPublicErrorCode')) {
          report(node, 'derive CapabilityInvocationErrorCode via Extract<CapabilityTransportPublicErrorCode, ...>')
        }
      } else if (file === surface && name === 'CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES') {
        const value = node.initializer
        if (!(value && ts.isAsExpression(value) && value.type.getText(source) === 'const' && ts.isArrayLiteralExpression(value.expression))) {
          report(node, 'transport public codes must be a literal tuple (as const)')
        }
      } else if (name === 'TOOL_ERROR_HINT' && ts.isVariableDeclaration(node)) {
        // UI copy may use a total Record over the owner's closed keys. Record<string,...> is a second code table.
        const key = node.type && ts.isTypeReferenceNode(node.type) && node.type.typeArguments?.[0]
        if (!key || !ts.isTypeReferenceNode(key) || key.typeName.getText(source) !== 'ToolHintCode') report(node, 'key tool hints by the closed code type')
      } else if ((namedRegistry.test(name) || additionalNames.has(name)) && !protocols[file]?.includes(name)) {
        const home = publicIdentityTypes.has(name) ? owner : domains
        if (file !== home) report(node, `${name}: declare the registry in ${home}`)
      }
    } else if (ts.isExportSpecifier(node) && (
      (file === 'src/desktop/onboardingBridgeTypes.ts' && node.name.text === 'ExistingConnectionErrorCode') ||
      (file === 'electron/capabilityCore/canvasReadSurfaceRegistry.ts' && node.name.text === 'SurfacePortErrorCode')
    )) {
      report(node, 'import the code type directly from its owner')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}

export function checkRegistries(files, read) {
  const problems = [...taxonomyFiles].filter((file) => !files.includes(file)).map((file) => `${file}: missing error taxonomy`)
  for (const file of files) {
    if (!/^(src|electron)\//.test(file) || !isScannableSource(file)) continue
    problems.push(...registryProblems(file, read(file)))
  }
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const args = process.argv.slice(2)
  if (args.length && !(args.length === 2 && args[0] === '--source-ref' && !args[1].startsWith('-'))) {
    throw new Error('Usage: node scripts/check-error-registries.mjs [--source-ref <commit>]')
  }
  const snapshot = args.length ? gitRefSource(root, args[1]) : null
  const files = snapshot ? snapshot.listFiles().filter((file) => /^(src|electron)\//.test(file) && isScannableSource(file)) :
    trackedFiles({ cwd: root, roots: ['src', 'electron'] })
  snapshot?.preload(files)
  const problems = checkRegistries(files, snapshot?.read ?? ((file) => fs.readFileSync(path.join(root, file), 'utf8')))
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else {
    console.log('Error registry ownership verified.')
  }
}
