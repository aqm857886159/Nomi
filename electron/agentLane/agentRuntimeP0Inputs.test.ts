import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as logger from '../logging/logger';
import { setDesktopLocale } from '../desktopLocale';
import type { AgentContextSnapshot } from '../shared/agentContextSnapshot';
import type { TargetRef } from '../shared/capabilityTargeting';
import { capabilitySupportsUndo } from '../shared/agentCapabilities/registry';
import {
  ADMISSION_REJECTION_HINTS,
  admissionNextActionEn,
} from '../shared/agentCapabilities/admissionRejectionHints';
import {
  generationProblemModelText,
  generationProblemNextActionEn,
  generationProblemFrom,
} from '../shared/generationProblem';
import { ADMISSION_REJECTION_CODES } from '../shared/observability/errorTaxonomyDomains';
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision';
import { hasCredentialBearingDiagnostic } from '../shared/agentLane/laneToolFailureEnvelope';
import { issuesFromJsonSchema, renderToolInputIssue, issuesFromParameterRejection, safeToolIssue } from '../shared/agentLane/toolInputIssues';
import { laneFailureOfThrown, safeLaneFailure, toolArgumentsRejected, renderLaneToolFailure } from '../shared/agentLane/laneToolContract';
import { buildToolErrorOutcome } from '../capabilityCore/mcpToolErrorResults';
import { createLaneApprovalGate } from './laneApprovalGate';
import { renderLaneAuthoritySection, replayInterruptedToolCalls, settleLaneToolResult } from './laneHostRecovery.mts';
import { createLaneModelRead } from './laneModelRead.mts';
import { rememberToolFailure } from './laneTools.mts';
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs';
import { createLaneTurnBudget } from './laneTurnBudget.mjs';
import { beforeToolRefusal, createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog';
import { formatLaneAmbientFocus } from './laneModelContext';
import type { OpenLaneOptions } from './laneRuntimePort';

afterEach(() => {
  setDesktopLocale('zh-CN');
});

describe('Wave P1 · Agent Runtime P0 Deterministic Fixes (PR #2)', () => {
  describe('2. Authority section & gate.describe truth and locale', () => {
    it('marks generation.plan, model.setup.open, and skill.write explicitly undoable: false', () => {
      expect(capabilitySupportsUndo('generation.plan')).toBe(false);
      expect(capabilitySupportsUndo('generate')).toBe(false);
      expect(capabilitySupportsUndo('add_shots')).toBe(false);
      expect(capabilitySupportsUndo('model.setup.open')).toBe(false);
      expect(capabilitySupportsUndo('start_model_setup')).toBe(false);
      expect(capabilitySupportsUndo('skill.write')).toBe(false);
      expect(capabilitySupportsUndo('save_skill')).toBe(false);
    });

    it('describes generate, ask_user, and start_model_setup by nextAction and localizes for en', () => {
      const specs = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG];
      let mode: 'request' | 'direct' = 'request';
      const gate = createLaneApprovalGate({
        specs,
        hasUserInterface: true,
        spendPolicy: () => ({ mode }),
      });

      setDesktopLocale('en');
      const reqGenerate = gate.describe({ toolCallId: '', toolName: 'generate', args: {} });
      expect(reqGenerate).toMatch(/spend confirmation card/i);
      expect(reqGenerate).toMatch(/not undoable/i);
      expect(reqGenerate).not.toMatch(/[\u4e00-\u9fff]/);

      mode = 'direct';
      const directGenerate = gate.describe({ toolCallId: '', toolName: 'generate', args: {} });
      expect(directGenerate).toMatch(/direct/i);
      expect(directGenerate).toMatch(/spend confirmation card/i);
      expect(directGenerate).toMatch(/safety|brake/i);
      expect(specs.find(spec => spec.name === 'generate')?.description).toContain(directGenerate);
      expect(directGenerate).toMatch(/not undoable/i);
      expect(directGenerate).not.toMatch(/[\u4e00-\u9fff]/);

      const askDesc = gate.describe({ toolCallId: '', toolName: 'ask_user', args: {} });
      expect(askDesc).toMatch(/question card/i);
      expect(askDesc).toMatch(/without modifying/i);
      expect(askDesc).not.toMatch(/[\u4e00-\u9fff]/);

      const setupDesc = gate.describe({ toolCallId: '', toolName: 'start_model_setup', args: {} });
      expect(setupDesc).toMatch(/setup panel/i);
      expect(setupDesc).toMatch(/without modifying/i);
      expect(setupDesc).not.toMatch(/[\u4e00-\u9fff]/);

      const section = renderLaneAuthoritySection(
        gate,
        specs.filter((s) => ['generate', 'ask_user', 'start_model_setup', 'read_script'].includes(s.name)).map((s) => ({
          name: s.name,
          label: s.name,
          description: '',
          parameters: { type: 'object', properties: {} },
          execute: async () => ({ content: [], details: {} }),
        })),
        { tools: specs } as unknown as OpenLaneOptions,
      );
      expect(section).not.toMatch(/[\u4e00-\u9fff]/);

      setDesktopLocale('zh-CN');
      expect(gate.describe({ toolCallId: '', toolName: 'generate', args: {} })).toContain('费用确认卡');
      mode = 'request';
      const zhGenerate = gate.describe({ toolCallId: '', toolName: 'generate', args: {} });
      expect(zhGenerate).toContain('费用确认卡');
      expect(zhGenerate).toContain('无法撤销');
      expect(zhGenerate).not.toContain('可撤销');
    });
  });

  describe('3. Preserve real native pi coding tool errors', () => {
    const decision = laneFailureOfThrown('bash', undefined);
    const genericFailure = renderLaneToolFailure(decision);
    const breakerStop = 'bash has failed 2 times with identical arguments since it last succeeded. Do not send it again in this turn.';

    afterEach(() => { vi.restoreAllMocks(); });

    function settleStderr(chunks: string[], stop?: string, toolCall = { id: 'c-secret', name: 'bash' }) {
      return settleLaneToolResult({
        toolCall, args: {},
        result: { content: chunks.map(text => ({ type: 'text', text })) },
        isError: true, options: {}, gate: undefined, directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: stop ? 2 : 1, stop }) },
      });
    }

    it('keeps ENOENT / stderr / exit code text when settling a native tool error', () => {
      const rawError = 'ENOENT: no such file or directory, open \'/project/missing.md\'';
      const settled = settleLaneToolResult({
        toolCall: { id: 'c-read', name: 'read' },
        args: { path: 'missing.md' },
        result: { content: [{ type: 'text', text: rawError }] },
        isError: true,
        options: {},
        gate: undefined,
        directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: 1 }) },
      });
      expect(settled?.details).toEqual({ failure: { code: 'tool_execution_failed' } });
      expect(settled?.content?.[0]?.text).toContain('ENOENT: no such file or directory');
      expect(settled?.content?.[0]?.text).not.toContain('/project/missing.md');
    });

    function expectNativeDiagnostic(raw: string, expected: string, stop?: string) {
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      function check(chunks: string[]) {
        warn.mockClear();
        const settled = settleStderr(chunks, stop);
        expect.soft(settled).toStrictEqual({
          details: { failure: { code: 'tool_execution_failed' } },
          content: [{ type: 'text', text: expected }],
        });
        // Check the complete payload before the logger can apply its own masking.
        expect(warn.mock.calls).toStrictEqual([['agent', 'lane-tool-failed', {
          tool: 'bash', firstLine: expected.split('\n', 1)[0]!.slice(0, 200), consecutive: stop ? 2 : 1,
        }]]);
        return settled?.content?.[0]?.text ?? '';
      }
      const first = check([raw]);
      check(Array.from(raw)); // Split even inside a flag, escape sequence or CRLF.
      check([first]);
    }

    it.each([
      'API\tKey: demo987',
      'API  Key: demo987',
      JSON.stringify({ stderr: 'error\nPASSWORD=a,demo987' }),
      JSON.stringify({ stderr: '--token\tdemo987' }),
      '{"pass\\u0077ord":"demo987"}',
      '--api-\\\nkey=demo987',
      '?sig=demo987',
      '{"url":"https://x.test/?key=demo987"}',
      'HTTP 401 Basic dXNlcjpwYXNz',
      'clientApiKey=demo987',
      'pass\\u{77}ord: demo987',
      '--to\\x6ben\\tdemo987',
      'error\\\\nPASSWORD=a,demo987',
      '--api-key="demo987',
      '--lease-handle=demo987',
      'PASSWORD=a,demo987',
      'PASSWORD=a\\;demo987',
      '--token \\\ndemo987',
      '--token\\\r\ndemo987',
      '{"command":"--token=\\"demo987\\""}',
      'HTTP 401 Authorization: Bearer demo-bearer-value\r\nAPI_KEY=demo-private-value\n\n'
        + 'Authorization: ApiKey demo-api-value\ncli --api-key demo-flag-value --verbose\r\nexit code 1\n',
      'safe-looking first line\nPASSWORD=a}demo987\nexit code 2',
      'Authorization: ApiKey demo-api-value',
      'Authorization: Token token="demo987"',
      'Authorization: CustomScheme xyz123',
      'Authorization: Custom a=b, c="demo987"\rexit code 1',
      '-H "Authorization: ApiKey demo987"',
      'Authorization=Bearer -demo987',
      'Authorization=abc;exit 1',
      'Authorization=abc\\;demo987|exit 1',
      'Authorization: abc;demo987\nexit 1',
      'Authorization="abc;demo987";exit 1',
      'Authorization=Custom -demo987, extra="value"\nexit 1',
      'token=Basic --demo987',
      'token=Bearer -demo987 auth_token:Basic --demo987',
      'Authorization=x\\;y --token z -v',
      'Authorization: Bearer -demo987\nexit 1',
      'Basic demo987\nAuthorization: CustomScheme xyz123',
      'Basic demo987',
      'Bearer demo987',
      'Bearer\ndemo987',
      'Basic\\\r\ndemo987',
      '--api-key demo987',
      '--refresh-token demo987 --verbose',
      '--token "demo987',
      '--token "x"demo987',
      '--token 202 555 0144',
      '--token Bearer --password demo987',
      '--token Bearer -demo987',
      '--token Bearer "x"demo987',
      '--token "x"\'demo987\'',
      '--token "x"\'"\'"\'demo987\'"\'"\'\'',
      "--token 'demo'\\''tail987'",
      '--token "x"\'demo987\nexit code 1',
      '--token "demo987\r\nexit code 1',
      '--token = "demo987" --verbose',
      'run --token Bearer abc;exit 1',
      '--token -demo987',
      '--token demo\\ tail987 --verbose --dry-run',
      '--password a}demo987',
      'run --token abc;PASSWORD="demo987"',
      '--token  -v --api-key\tdemo987',
      '--api-key <redacted> --dry-run',
      '--token demo987 Authorization: ApiKey xyz123',
      'PASSWORD=a}demo987',
      'PASSWORD=}demo987;exit 1',
      'run --password a]demo987',
      'run --password a)demo987',
      "password='demo987\nexit code 1",
      'PASSWORD=]demo987',
      'PASSWORD=a]demo987',
      'PASSWORD=a)demo987',
      'PASSWORD=a}demo987 --token xyz123\r\nexit code 2',
      'API Key: demo987',
      '{"API Key":"demo987"}',
      '{"stderr":"{\\"password\\":\\"demo987\\"}"}',
      'curl -H "X-API-Key: x" -H "X-Auth-Token: demo987"',
      'curl "https://x.test/?token=a;demo987"',
      'curl https://x.test/?token=a;PASSWORD="demo987"',
      'X-Auth-Token: demo987',
      'WARN {"x":1\n{"stderr":"--token \\"x demo987\\""}',
      'WARN {"bad":"oops {"stderr":"--token \\"x demo987\\""}',
      'curl -H "X-API-Key: x" -v;exit 1',
      'WARN {"stderr":"Authorization: Token token=\\"demo987\\""}',
      'WARN {"stderr":"run --api-key demo987\nexit code 1"}',
      'WARN {"stderr":"run --api-key demo987\\nexit code 1"}',
      'WARN [unclosed\nINFO {"stderr":"--token demo987\\nexit code 1"}',
      '{"command":"curl -H \\"Authorization: ApiKey demo987\\" -v"}',
    ])('replaces the entire credential-bearing diagnostic in the result and warning: %s', raw => {
      expectNativeDiagnostic(raw, genericFailure);
    });

    it.each([
      'API Key', 'api secret', 'Client Secret', 'private key', 'access token', 'refresh token', 'auth token', 'Lease Handle',
      'api-key', 'api_key', 'APIKEY', 'api-secret', 'client-secret', 'private-key', 'access-token',
      'refreshToken', 'auth_token', 'token', 'secret', 'password', 'passwd', 'passphrase', 'pwd',
      'authorization', 'lease', 'lease-handle', 'lease_handle', 'credential', 'credentials',
    ])('discards stderr containing a %s assignment, JSON field or CLI argument', name => {
      expectNativeDiagnostic(name + '=demo987', genericFailure);
      expectNativeDiagnostic(JSON.stringify({ [name]: 'demo987' }), genericFailure);
      expectNativeDiagnostic('--' + name + ' demo987 --verbose', genericFailure);
    });

    it.each([
      '--token --dry-run',
      'run --token  --dry-run --api-key\t -v --secret  ',
    ])('treats an ambiguous long option directly after a secret flag as a possible value: %s', raw => {
      expectNativeDiagnostic(raw, genericFailure);
    });

    it('discards the whole diagnostic even with unpaired escaped quotes', () => {
      const raw = Array.from({ length: 352 }, (_, i) => 'token=' + '\\'.repeat(2 * i + 1) + '"demo987').join('\n');
      expectNativeDiagnostic(raw, genericFailure);
    });

    it('detects credential markers in deeply nested or interrupted JSON', () => {
      let raw = '--token "x demo987"\nexit code 1';
      for (let i = 0; i < 15; i++) raw = JSON.stringify({ stderr: raw });
      expectNativeDiagnostic(raw, genericFailure);
      expectNativeDiagnostic('{"x":1\n'.repeat(10_000) + '{"credentials":{"value":"demo987"}}', genericFailure);
    });

    it.each([
      'ENOENT',
      'bash: foo: command not found',
      'exit code 2',
      'Token expired\nexit code 1',
      '{"message":"Token expired","status":401}',
      '--token -v --dry-run',
      'not--token value --token-count 12',
      'run --token  -v --api-key\t -s --dry-run',
      'run --secret\nexit code 2',
      ' \r\n\n',
      'bash: foo: command not found\r\n\nexit code 2\n',
      'diagnostic: ' + genericFailure,
    ])('keeps clean stderr verbatim across chunks and repeated settlement: %s', raw => {
      expectNativeDiagnostic(raw, raw);
    });

    it.each([
      ['HTTP 500 Basic validation failed', 'HTTP 500 <redacted> failed'],
      ['HTTP 500 Basic Auth failed', 'HTTP 500 <redacted> failed'],
      ['HTTP 500 Basic validation failed for user@example.net', 'HTTP 500 <redacted> failed for <redacted>'],
      ['Error user@example.net: command not found', 'Error <redacted>: command not found'],
      ['open "/project/missing.md" failed', 'open "<path>" failed'],
      ['curl https://x.test/failed', 'curl <url>'],
      ...['sk', 'pk', 'rk', 'ghp'].map(prefix => ['error ' + prefix + '-0123456789abcdef', 'error <redacted>']),
      ['error ' + ['eyJhbGci', 'payload', 'signature'].join('.'), 'error <redacted>'],
      ['error ' + 'AKIA' + '1234567890ABCDEF', 'error <redacted>'],
      ['error ' + 'x'.repeat(42), 'error <redacted>'],
    ])('retains the surrounding diagnostic after shared redaction: %s', (raw, expected) => {
      expectNativeDiagnostic(raw, expected);
    });

    it('renders only the generic failure with a single breaker stop for unsafe stderr', () => {
      expectNativeDiagnostic('bash: --token demo987\nexit code 2', renderLaneToolFailure(decision, breakerStop), breakerStop);
    });

    it('keeps literal Next: lines and appends the breaker stop only once for clean stderr', () => {
      const raw = 'bash: foo: command not found\nNext: a literal stderr line\nmore diagnostics\nexit code 2';
      expectNativeDiagnostic(raw, raw + '\n\n' + breakerStop, breakerStop);
    });

    it.each([
      'Error user@example.net: command not found', 'Token expired', 'not--token value --token-count 12',
      '--token -v --dry-run', 'HTTP 500 Basic validation failed', 'HTTP 500 Basic Auth failed',
    ])('does not classify ordinary diagnostics as credentials: %s', text => {
      expect(hasCredentialBearingDiagnostic(text)).toBe(false);
    });

    it.each([
      ['--lease-handle=demo987', '<redacted>'],
      ['totally-not-a-model', 'totally-not-a-model'],
    ])('protects list_models before replay, settlement and logging: %s', async (model, expected) => {
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      const tool = createLaneModelRead(() => [], () => undefined);
      const call = { id: 'model-miss', name: tool.name };
      const result = await tool.execute(call.id, { model });
      const raw = result.content[0]!.text;
      const settled = settleStderr([raw], undefined, call);
      expect(call.name).toBe('list_models');
      expect(result).toMatchObject({ isError: true, details: { error: 'Unknown model: ' + expected } });
      expect(JSON.parse(raw)).toStrictEqual(result.details);
      expect(settled?.content?.[0]?.text ?? raw).toContain(expected);
      expect(warn).toHaveBeenCalledOnce();
      expect(JSON.stringify([result, settled, warn.mock.calls])).not.toContain('demo987');
    });

    it.each(['--api-key demo987', 'Shot s1 duration 2s is below minimum 4s.'])(
      'keeps safe generation_not_started detail through settlement: %s', message => {
        const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
        const call = { id: 'not-started', name: 'generate' };
        const failure = laneFailureFromDecision({
          toolName: call.name, code: 'generation_execution_failed', submissionStarted: false,
          message, fallbackCode: 'tool_execution_failed', nextAction: '',
        });
        rememberToolFailure(call.id, failure);
        const body = renderLaneToolFailure(failure);
        const settled = settleStderr([body], undefined, call);
        const text = settled?.content?.[0]?.text ?? body;
        expect(text).toContain('nothing was spent');
        expect(warn).toHaveBeenCalledOnce();
        expect(JSON.stringify([failure, text, warn.mock.calls])).not.toContain('demo987');
        if (message.startsWith('Shot')) expect(text).toContain(message);
      },
    );

    it('rebuilds unsafe Pi text from a safe recorded decision even without a breaker stop', () => {
      const failure = { code: 'generation_not_started', message: 'Nothing was spent.', nextAction: 'Check the shot.' };
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      rememberToolFailure('c-secret', failure);
      const settled = settleStderr(Array.from('--api-key demo987'));
      expect(settled?.content?.[0]?.text).toBe(renderLaneToolFailure(failure));
      expect(warn).toHaveBeenCalledWith('agent', 'lane-tool-failed', expect.objectContaining({ firstLine: failure.message }));
    });

    it.each(['?sig=demo987', '{"url":"https://x.test/?key=demo987"}', '--api-key demo987'])(
      'discards the full diagnostic idempotently on credential markers: %s', raw => {
        expect(hasCredentialBearingDiagnostic(raw)).toBe(true);
        expectNativeDiagnostic(raw, genericFailure);
      },
    );

    it('has no nested quantifiers in the diagnostic regex ASTs', () => {
      const eslintRequire = createRequire(createRequire(import.meta.url).resolve('eslint'));
      const { parseRegExpLiteral, visitRegExpAST } = eslintRequire('@eslint-community/regexpp');
      // A clean input reaches every matcher, including the expanded RegExp constructors.
      const exec = vi.spyOn(RegExp.prototype, 'exec');
      hasCredentialBearingDiagnostic('ordinary\\ttext\\\ncontinued');
      const patterns = new Set(exec.mock.contexts.map(pattern => String(pattern)));
      exec.mockRestore();
      expect(patterns.size).toBeGreaterThanOrEqual(8);
      for (const pattern of patterns) {
        let depth = 0;
        visitRegExpAST(parseRegExpLiteral(pattern), {
          onQuantifierEnter() { expect(++depth, pattern).toBe(1); },
          onQuantifierLeave() { depth--; },
        });
      }
    });

    it.each([
      JSON.stringify({ stderr: '--api-\\\nkey=demo987' }),
      JSON.stringify({ stderr: '--api-\\\r\nkey=demo987' }),
      'clientAPIKey=demo987',
      'oauth2Token=demo987',
      '{"pass\\u005cu0077ord":"demo987"}',
    ])('catches REV-10 encoded/camelCase credential markers: %s', raw => {
      expect(hasCredentialBearingDiagnostic(raw)).toBe(true);
      expectNativeDiagnostic(raw, genericFailure);
    });

    it('drops credential-bearing message, nextAction, and allowed values in safeLaneFailure and breaker stops', () => {
      const unsafe = safeLaneFailure({
        code: 'generation_not_started',
        message: '--api-\\\nkey=demo987',
        nextAction: '--token demo987',
        allowed: ['--lease-handle=demo987', '720P'],
      });
      expect(JSON.stringify(unsafe)).not.toContain('demo987');
      expect(unsafe.allowed).toEqual(['720P']);

      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      const turn = createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined);
      const boundary = createLaneToolInputBoundary({ turn, specs: [] });
      for (const id of ['r1', 'r2']) {
        turn.beginToolBatch([{ name: 'bash' }], new Set(['bash']));
        rememberToolFailure(id, {
          code: 'generation_not_started',
          message: '--api-\\\nkey=demo987',
          nextAction: '--token demo987',
          allowed: ['--lease-handle=demo987', '720P'],
        });
        const settled = settleLaneToolResult({
          toolCall: { id, name: 'bash' }, args: { cmd: 'x' },
          result: { content: [{ type: 'text', text: '--api-\\\nkey=demo987' }] },
          isError: true, options: {}, gate: undefined, directlyApplied: new Set(), toolInput: boundary,
        });
        expect(JSON.stringify(settled)).not.toContain('demo987');
      }
      expect(JSON.stringify(warn.mock.calls)).not.toContain('demo987');
    });

    it.each([
      'API\tKey: demo987',
      'API  Key: demo987',
      JSON.stringify({ stderr: 'error\nPASSWORD=a,demo987' }),
      JSON.stringify({ stderr: '--token\tdemo987' }),
      '{"pass\\u0077ord":"demo987"}',
      '--api-\\\nkey=demo987',
      '--api-key demo987',
    ])('redacts credential-bearing values in safeToolIssue immediate rejections: %s', raw => {
      const cleaned = safeToolIssue({ path: 'scope', kind: 'not_allowed', received: raw, allowed: ['full', raw] });
      expect(JSON.stringify(cleaned)).not.toContain('demo987');
      expect(cleaned.allowed).toEqual(['full']);
    });

    it('scrubs credential-bearing errors in replayInterruptedToolCalls before session persistence', async () => {
      const appended: unknown[] = [];
      const historyItems: unknown[] = [];
      const settle = vi.fn(() => ({ consecutive: 1 }));
      await replayInterruptedToolCalls({
        laneName: 'test',
        toolInput: { settle, finishBatch: vi.fn() },
        session: {
          getTipId: () => 'tip-1',
          appendMessage: async (msg: unknown) => { appended.push(msg); return `e-${appended.length}`; },
          getEntry: (id: string) => ({ id }),
          manager: { buildSessionProjection: () => ({ entries: [] }) },
          activeTranscript: () => [],
        } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['session'],
        history: { append: (item: unknown) => { historyItems.push(item); } } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['history'],
        interrupted: {
          ids: ['c-replay-1', 'c-replay-2'],
          unpairedCalls: [
            { type: 'toolCall', id: 'c-replay-1', name: 'look_at_media', arguments: {} },
            { type: 'toolCall', id: 'c-replay-2', name: 'look_at_media', arguments: {} },
          ],
        },
        executableTools: () => [{
          name: 'look_at_media',
          executionPolicy: { kind: 'pure_read', replay: 'safe' },
          replay: 'safe',
          execute: async (id: string) => {
            if (id === 'c-replay-1') {
              return { isError: true, content: [{ type: 'text', text: '--api-key demo987' }], details: { error: '--api-key demo987' } };
            }
            throw Object.assign(new Error('--api-key demo987'), { code: 'capability_execution_failed' });
          },
        } as unknown as ReturnType<Parameters<typeof replayInterruptedToolCalls>[0]['executableTools']>[number]],
        runBeforeToolHook: async () => undefined,
        flushDeferredNotes: async () => undefined,
        publish: () => undefined,
        driveOperation: async () => undefined,
        signal: new AbortController().signal,
      });
      expect(appended).toHaveLength(2);
      expect(historyItems).toHaveLength(2);
      expect(settle).toHaveBeenCalledTimes(2);
      for (const id of ['c-replay-1', 'c-replay-2']) {
        expect(settle).toHaveBeenCalledWith('look_at_media', true, expect.objectContaining({ code: expect.any(String) }), {}, id);
      }
      expect(JSON.stringify(settle.mock.calls)).not.toContain('demo987');
      expect(JSON.stringify(appended)).not.toContain('demo987');
    });

    it.each([
      '\u001b[31m--api-key demo987\u001b[0m',
      '\\u001b[31m--api-key demo987\\u001b[0m',
    ])('strips ANSI escapes before credential detection (F1): %s', raw => {
      expect(hasCredentialBearingDiagnostic(raw)).toBe(true);
      expectNativeDiagnostic(raw, genericFailure);
      expect(hasCredentialBearingDiagnostic('\u001b[31mbash: foo: command not found\u001b[0m')).toBe(false);
    });

    it('scrubs nested problem.nearest and problem.allowed in generation_not_started (F2)', () => {
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      const nearestFailure = laneFailureFromDecision({
        toolName: 'generate',
        code: 'generation_execution_failed',
        message: undefined,
        submissionStarted: false,
        problem: generationProblemFrom({ code: 'unknown_model', nearest: '--api-key demo987' }),
        fallbackCode: 'tool_execution_failed',
        nextAction: '',
      });
      const allowedFailure = laneFailureFromDecision({
        toolName: 'generate',
        code: 'generation_execution_failed',
        message: undefined,
        submissionStarted: false,
        problem: generationProblemFrom({ code: 'ratio_not_in_mode', allowed: ['--lease-handle=demo987', '720P'] }),
        fallbackCode: 'tool_execution_failed',
        nextAction: '',
      });
      rememberToolFailure('f2-nearest', nearestFailure);
      rememberToolFailure('f2-allowed', allowedFailure);
      const s1 = settleStderr([renderLaneToolFailure(nearestFailure)], undefined, { id: 'f2-nearest', name: 'generate' });
      const s2 = settleStderr([renderLaneToolFailure(allowedFailure)], undefined, { id: 'f2-allowed', name: 'generate' });
      expect(JSON.stringify([nearestFailure, allowedFailure, s1, s2, warn.mock.calls])).not.toContain('demo987');
      expect(allowedFailure.problem?.allowed).toEqual(['720P']);
    });

    it('scrubs credential-bearing replay details even when error text looks benign (F3)', async () => {
      const appended: unknown[] = [];
      await replayInterruptedToolCalls({
        laneName: 'test',
        toolInput: { settle: () => ({ consecutive: 1 }), finishBatch: vi.fn() },
        session: {
          getTipId: () => 'tip-1',
          appendMessage: async (msg: unknown) => { appended.push(msg); return 'e-1'; },
          getEntry: (id: string) => ({ id }),
        } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['session'],
        history: { append: () => undefined } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['history'],
        interrupted: { ids: ['f3'], unpairedCalls: [{ type: 'toolCall', id: 'f3', name: 'look_at_media', arguments: {} }] },
        executableTools: () => [{
          name: 'look_at_media',
          executionPolicy: { kind: 'pure_read', replay: 'safe' },
          replay: 'safe',
          execute: async () => ({ isError: true, content: [{ type: 'text', text: 'Read failed' }], details: { error: '--api-key demo987' } }),
        } as unknown as ReturnType<Parameters<typeof replayInterruptedToolCalls>[0]['executableTools']>[number]],
        runBeforeToolHook: async () => undefined,
        flushDeferredNotes: async () => undefined,
        publish: () => undefined,
        driveOperation: async () => undefined,
        signal: new AbortController().signal,
      });
      expect(appended).toHaveLength(1);
      expect(JSON.stringify(appended)).not.toContain('demo987');
    });

    it('blocks credential-bearing plain Error in beforeToolRefusal (F4)', async () => {
      expect(beforeToolRefusal(new Error('--api-key demo987'))).toBeUndefined();
      const turn = createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined);
      turn.beginToolBatch([{ name: 'read_script' }], new Set(['read_script']));
      const boundary = createLaneToolInputBoundary({ turn, specs: [] });
      const msg = await boundary.prepare('read_script', {}, () => { throw new Error('--api-key demo987'); });
      expect(msg).toBeDefined();
      expect(msg).not.toContain('demo987');
    });

    it.each([
      '\u001b]0;--api-key demo987\u0007',
      '\\u001b]0;--api-key demo987\\u0007',
    ])('keeps OSC payload inspectable for credential detection (REV-12 P0-1): %s', raw => {
      expect(hasCredentialBearingDiagnostic(raw)).toBe(true);
      expectNativeDiagnostic(raw, genericFailure);
    });

    it('scrubs CSI-wrapped problem.nearest/allowed before sanitizeCapabilityErrorText and updates next (REV-12 P0-2/P2-1)', () => {
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      const nearestFailure = laneFailureFromDecision({
        toolName: 'generate',
        code: 'generation_execution_failed',
        message: undefined,
        submissionStarted: false,
        problem: generationProblemFrom({ code: 'unknown_model', nearest: '\u001b[31m--api-key demo987\u001b[0m' }),
        fallbackCode: 'tool_execution_failed',
        nextAction: '',
      });
      const allowedFailure = laneFailureFromDecision({
        toolName: 'generate',
        code: 'generation_execution_failed',
        message: undefined,
        submissionStarted: false,
        problem: generationProblemFrom({ code: 'ratio_not_in_mode', allowed: ['\u001b[31m--lease-handle=demo987\u001b[0m', '720P'] }),
        fallbackCode: 'tool_execution_failed',
        nextAction: '',
      });
      expect(JSON.stringify([nearestFailure, allowedFailure, warn.mock.calls])).not.toContain('demo987');
      expect(nearestFailure.problem?.nearest).toBeUndefined();
      expect(nearestFailure.problem?.next).toBe('pick_from_list_models');
      expect(allowedFailure.problem?.allowed).toEqual(['720P']);
    });

    it('redacts credential-bearing error in replayInterruptedToolCalls outer catch logWarn (REV-12 P0-3)', async () => {
      const warn = vi.spyOn(logger, 'logWarn').mockImplementation(() => undefined);
      const finishBatch = vi.fn();
      await replayInterruptedToolCalls({
        laneName: 'test',
        toolInput: { settle: () => ({ consecutive: 1 }), finishBatch },
        session: {
          getTipId: () => 'tip-1',
          appendMessage: async () => 'e-1',
          getEntry: (id: string) => ({ id }),
        } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['session'],
        history: { append: () => undefined } as unknown as Parameters<typeof replayInterruptedToolCalls>[0]['history'],
        interrupted: { ids: ['hook-err'], unpairedCalls: [{ type: 'toolCall', id: 'hook-err', name: 'look_at_media', arguments: {} }] },
        executableTools: () => [{
          name: 'look_at_media',
          executionPolicy: { kind: 'pure_read', replay: 'safe' },
          replay: 'safe',
          execute: async () => ({ content: [], details: {} }),
        } as unknown as ReturnType<Parameters<typeof replayInterruptedToolCalls>[0]['executableTools']>[number]],
        runBeforeToolHook: async () => { throw new Error('--api-key demo987'); },
        flushDeferredNotes: async () => undefined,
        publish: () => undefined,
        driveOperation: async () => undefined,
        signal: new AbortController().signal,
      });
      expect(finishBatch).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledOnce();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('demo987');
      expect(String(warn.mock.calls[0]?.[3])).toContain('<redacted>');
    });
  });

  describe('4. Breaker contradiction, generation_not_started details, out_of_range bounds & transport hints', () => {
    it.each([true, undefined])('retains payment safety on the second generate failure (submissionStarted=%s)', (submissionStarted) => {
      const turn = createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined);
      const toolInput = createLaneToolInputBoundary({ turn, specs: [] });
      const failure = laneFailureFromDecision({
        toolName: 'generate', code: 'generation_execution_failed', message: undefined,
        fallbackCode: 'tool_execution_failed', nextAction: '', submissionStarted,
      });
      const body = renderLaneToolFailure(failure);
      for (const id of ['first', 'second']) {
        turn.beginToolBatch([{ name: 'generate' }], new Set(['generate']));
        rememberToolFailure(id, failure);
        const settled = settleLaneToolResult({
          toolCall: { id, name: 'generate' }, args: { operationId: 'op-1' },
          result: { content: [{ type: 'text', text: body }] }, isError: true,
          options: {}, gate: undefined, directlyApplied: new Set(), toolInput,
        });
        const text = settled?.content?.[0]?.text ?? body;
        expect(text).toContain('submission outcome may be unknown');
        expect(text).toContain('Query the same domain-qualified task');
        expect(text).toContain('Do not request payment or submit again');
        expect(text.match(/\nNext: /g)).toHaveLength(1);
        expect(text.includes('Do not send it again in this turn')).toBe(id === 'second');
        expect(settled?.details).toEqual({ failure: { code: 'generation_execution_failed' } });
      }
    });

    it('retains the domain spend block even when a retry stop is also required', () => {
      const text = renderLaneToolFailure({
        code: 'spend_blocked', message: 'Blocked', nextAction: 'Resubmit now.',
      }, 'Do not send it again in this turn.');
      expect(text).toContain('Do not resubmit.');
      expect(text).toContain('Do not send it again in this turn.');
      expect(text).not.toContain('Resubmit now.');
    });

    it('replaces Next action with stop when repeated-failure breaker trips in input boundary', () => {
      const turn = createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined);
      const boundary = createLaneToolInputBoundary({ turn, specs: [] });
      const tools: Parameters<typeof boundary.wrap>[0] = [{
        name: 'demo_tool',
        parameters: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
      }];
      const wrapped = boundary.wrap(tools);
      let firstErr = '';
      let secondErr = '';
      turn.beginToolBatch(tools, new Set(['demo_tool']));
      try { wrapped[0]!.prepareArguments!({}); } catch (e) { firstErr = (e as Error).message; }
      turn.beginToolBatch(tools, new Set(['demo_tool']));
      try { wrapped[0]!.prepareArguments!({}); } catch (e) { secondErr = (e as Error).message; }
      expect(firstErr).toMatch(/call demo_tool again/i);
      expect(secondErr).toContain('Do not send it again in this turn');
      expect(secondErr).not.toMatch(/call demo_tool again/i);
    });

    it('replaces trailing Next action with stop in settleLaneToolResult when breaker trips', () => {
      const failure = toolArgumentsRejected('add_shots', [{ path: 'shots.0', kind: 'invalid' }]);
      const body = renderLaneToolFailure(failure);
      rememberToolFailure('c1', failure);
      const stop = 'add_shots has failed 2 times with identical arguments since it last succeeded. Do not send it again in this turn.';
      const settled = settleLaneToolResult({
        toolCall: { id: 'c1', name: 'add_shots' },
        args: { shots: [] },
        result: { content: [{ type: 'text', text: body }] },
        isError: true,
        options: {},
        gate: undefined,
        directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: 2, stop }) },
      });
      expect(settled?.content?.[0]?.text).toContain('Validation failed for tool "add_shots"');
      expect(settled?.content?.[0]?.text).toContain('Do not send it again in this turn');
      expect(settled?.content?.[0]?.text).not.toMatch(/call add_shots again/i);
    });

    it('preserves message, issues, and problem on generation_not_started', () => {
      const issues = issuesFromParameterRejection({ code: 'parameter_out_of_range', path: 'parameters.duration', min: 4, max: 10 });
      const problem = generationProblemFrom({ code: 'duration_not_in_mode', field: 'durationSec', min: 4, max: 10, value: 2 });
      const failure = laneFailureFromDecision({
        toolName: 'generate',
        code: 'generation_execution_failed',
        submissionStarted: false,
        message: 'Shot s1 duration 2s is below minimum 4s.',
        issues,
        problem,
        fallbackCode: 'tool_execution_failed',
        nextAction: 'ignored',
      });
      expect(failure.code).toBe('generation_not_started');
      expect(failure.message).toContain('nothing was spent');
      expect(failure.message).toContain('Shot s1 duration 2s is below minimum 4s.');
      expect(failure.issues).toEqual(issues);
      expect(failure.problem).toEqual(problem);
    });

    it('emits and renders bounds for out_of_range issues from JSON Schema', () => {
      const issues = issuesFromJsonSchema(
        [{ message: 'data/duration must be <= 10, data/title must NOT have more than 20 characters' }],
        { duration: 15, title: 'x'.repeat(25) },
        {},
      );
      expect(issues[0]).toMatchObject({ path: 'duration', kind: 'out_of_range', max: 10 });
      expect(renderToolInputIssue(issues[0]!)).toContain('10');
      expect(issues[1]).toMatchObject({ path: 'title', kind: 'out_of_range', max: 20 });
      expect(renderToolInputIssue(issues[1]!)).toContain('20');
      // Strict inequality preserves expected when min/max shouldn't claim inclusive bound
      const strict = renderToolInputIssue({ path: 'count', kind: 'out_of_range', expected: '> 0' });
      expect(strict).toContain('> 0');
    });

    it('renders transport-aware hints without cross-transport leaks (lane vs mcp)', () => {
      for (const code of ADMISSION_REJECTION_CODES) {
        const laneHint = admissionNextActionEn(code, 'lane');
        expect(laneHint, code).not.toMatch(/\b(?:allowedKeys|closestKey|useField|expectedType|allowedValues|allowedVariantIds|nomi_model_setup)\b|`at`/);
        const mcpHint = admissionNextActionEn(code, 'mcp');
        expect(mcpHint, code).not.toMatch(/\b(?:look_at_media|look_at_canvas|list_models|start_model_setup)\b/);
      }
      expect(ADMISSION_REJECTION_HINTS.mode_input_missing.en + ADMISSION_REJECTION_HINTS.mode_input_missing.recover.map((r) => r.en).join(' '))
        .not.toMatch(/\b(?:look_at_media|look_at_canvas)\b/);

      const deletedProviderInput = { code: 'unknown_model' as const, model: 'foo@bar', deletedProvider: 'bar' };
      expect(generationProblemModelText(deletedProviderInput, 'lane')).not.toContain('nomi_model_setup');
      expect(generationProblemModelText(deletedProviderInput, 'lane')).toContain('start_model_setup');
      expect(generationProblemModelText(deletedProviderInput, 'mcp')).toContain('nomi_model_setup');

      const noDefaultProblem = generationProblemFrom({ code: 'no_default_model', media: 'image' });
      expect(generationProblemNextActionEn(noDefaultProblem, 'lane')).toContain('list_models');
      expect(generationProblemNextActionEn(noDefaultProblem, 'mcp')).not.toContain('list_models');
      expect(generationProblemNextActionEn(noDefaultProblem, 'mcp')).toContain('nomi_read');

      const mcpOutcome = buildToolErrorOutcome(
        'nomi_operation_plan',
        Object.assign(new Error('No model'), { code: 'generation_input_invalid', problem: noDefaultProblem }),
        'en',
      );
      expect(mcpOutcome.outcome.nextAction).not.toContain('list_models');
      expect(mcpOutcome.outcome.nextAction).toContain('nomi_read');
    });

    it('uses lane transport wording inside toolArgumentsRejected / renderLaneToolFailure', () => {
      const f = toolArgumentsRejected('add_shots', [{ path: 'shots.0.x', kind: 'out_of_range', expected: '<= 10' }]);
      expect(renderLaneToolFailure(f)).toContain('<= 10');
    });
  });

  describe('5. formatLaneAmbientFocus deduplication & no silent 12-item truncation', () => {
    const documentTarget = {
      kind: 'document', documentId: 'doc-1',
      anchor: { kind: 'cursor', position: 1, beforeHash: 'before', afterHash: 'after' },
    } as const satisfies TargetRef;

    it('deduplicates only the matching entities and the exact document anchor', () => {
      const contextSnapshot: AgentContextSnapshot = {
        version: 1,
        handles: [{
          id: 'h1', kind: 'canvasNode', targetId: 'n1', revision: '1', intentRole: 'target',
          display: { title: 'Shot 1' },
          locator: { type: 'canvasSelection', nodeIds: ['n1', 'n2'] },
        }, {
          id: 'h2', kind: 'timelineClip', targetId: 'c1', revision: '1', intentRole: 'target',
          display: { title: 'Clip 1' },
          locator: { type: 'clipSelection', clipIds: ['c1'] },
        }, {
          id: 'h3', kind: 'document', targetId: 'doc-1', revision: '1', intentRole: 'target',
          display: { title: 'Script' },
          locator: { type: 'documentAnchor', anchor: documentTarget.anchor },
        }],
      };
      const line = formatLaneAmbientFocus({
        admissionSurface: 'canvas',
        documentId: 'doc-1',
        target: { kind: 'canvas', nodeIds: ['n1', 'n2', 'n3', 'c1'], groupIds: ['g1'] },
        contextSnapshot,
      });
      expect(line).toContain('surface=canvas');
      expect(line).toContain('documentId=doc-1');
      expect(line).toContain('selectedGroups=[g1]');
      expect(line).toContain('selectedNodes=[n3,c1]');
      expect(formatLaneAmbientFocus({
        target: { kind: 'canvas-result', nodeId: 'n1', resultId: 'r1' }, contextSnapshot,
      })).toContain('selectedResult=n1/r1');
      expect(formatLaneAmbientFocus({
        target: { kind: 'timeline', clipIds: ['c1', 'c2', 'n1'] }, contextSnapshot,
      })).toContain('selectedClips=[c2,n1]');
      expect(formatLaneAmbientFocus({ target: documentTarget, contextSnapshot })).not.toContain('documentAnchor=');
      expect(formatLaneAmbientFocus({
        target: { ...documentTarget, documentId: 'doc-2' }, contextSnapshot,
      })).toContain('documentAnchor=cursor');
      expect(formatLaneAmbientFocus({
        target: { ...documentTarget, anchor: { ...documentTarget.anchor, position: 2 } }, contextSnapshot,
      })).toContain('documentAnchor=cursor');
    });

    it('keeps selected nodes outside the snapshot projection budget', () => {
      const contextSnapshot: AgentContextSnapshot = {
        version: 1,
        handles: Array.from({ length: 100 }, (_, i) => ({
          id: `h${i}`, kind: 'canvasNode', targetId: `n${i}`, revision: '1', intentRole: 'target',
          display: { title: `Shot ${i}` },
        })),
      };
      expect(formatLaneAmbientFocus({
        target: { kind: 'canvas', nodeIds: ['n99'] }, contextSnapshot,
      })).toContain('selectedNodes=[n99]');
    });

    it('does not silently truncate un-snapshotted selection lists past 12 items', () => {
      const nodeIds = Array.from({ length: 15 }, (_, i) => `node-${i + 1}`);
      const clipIds = Array.from({ length: 14 }, (_, i) => `clip-${i + 1}`);
      expect(formatLaneAmbientFocus({ target: { kind: 'canvas', nodeIds } })).toContain('node-15');
      expect(formatLaneAmbientFocus({ target: { kind: 'timeline', clipIds } })).toContain('clip-14');
      expect(formatLaneAmbientFocus({ target: documentTarget })).toContain('documentAnchor=cursor');
    });
  });
});
