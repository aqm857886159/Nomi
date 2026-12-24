import { afterEach, describe, expect, it } from 'vitest';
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
import { ADMISSION_REJECTION_CODES } from '../shared/observability/errorTaxonomy';
import { redactKernel } from '../shared/redaction/redactKernel';
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision';
import { issuesFromJsonSchema, renderToolInputIssue, issuesFromParameterRejection } from '../shared/agentLane/toolInputIssues';
import { toolArgumentsRejected, renderLaneToolFailure } from '../shared/agentLane/laneToolContract';
import { buildToolErrorOutcome } from '../capabilityCore/mcpToolErrorResults';
import { createLaneApprovalGate } from './laneApprovalGate';
import { renderLaneAuthoritySection, settleLaneToolResult } from './laneHostRecovery.mts';
import { rememberToolFailure } from './laneTools.mts';
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs';
import { createLaneTurnBudget } from './laneTurnBudget.mjs';
import { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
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
      expect(capabilitySupportsUndo('draft_shots')).toBe(false);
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
        policy: () => ({ mode }),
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
    function settleStderr(...chunks: string[]) {
      return settleLaneToolResult({
        toolCall: { id: 'c-secret', name: 'bash' }, args: {},
        result: { content: chunks.map(text => ({ type: 'text', text })) },
        isError: true, options: {}, gate: undefined, directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: 1 }) },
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

    it('redacts credentials across stderr chunks before returning native diagnostics', () => {
      const settled = settleStderr(
        'HTTP 401 Authorization: Bear',
        'er demo-bearer-value\nAPI_KEY=demo-private-value\nAuthorization: Api',
        'Key demo-api-value\ncli --api-key demo-flag-value --verbose\nexit code 1',
      );
      expect(JSON.stringify(settled)).not.toMatch(/demo-bearer-value|demo-private-value|demo-api-value|demo-flag-value/);
      expect(settled?.content?.[0]?.text).toBe([
        'HTTP 401 Authorization: <redacted>', 'API_KEY=<redacted>', 'Authorization: <redacted>',
        'cli --api-key <redacted> --verbose', 'exit code 1',
      ].join('\n'));
    });

    it.each([
      ['API ', 'Key: demo987', 'API Key: <redacted>'],
      ['{"API K', 'ey":"demo987"}', '{"API Key":"<redacted>"}'],
      ['Authorization=Bearer -', 'demo987', 'Authorization=<redacted>'],
      ['Authorization=abc;', 'exit 1', 'Authorization=<redacted>;exit 1'],
      ['Authorization=abc\\', ';demo987|exit 1', 'Authorization=<redacted>|exit 1'],
      ['Authorization: abc;', 'demo987\nexit 1', 'Authorization: <redacted>\nexit 1'],
      ['Authorization: Bearer ', '-demo987\nexit 1', 'Authorization: <redacted>\nexit 1'],
      ['token=Basic ', '--demo987', 'token=<redacted>'],
      ['run --token abc;PASS', 'WORD="demo987"', 'run --token <redacted>;PASSWORD="<redacted>"'],
      ['curl https://x.test/?token=a;', 'PASSWORD="demo987"', 'curl <url>;PASSWORD="<redacted>"'],
      ['{"body":"{\\"stderr\\":\\"https://x.test/a', '/b\\"}"}', '{"body":"{\\"stderr\\":\\"<url>\\"}"}'],
      ['PASSWORD=', ']demo987', 'PASSWORD=<redacted>'],
      ['PASSWORD=a]', 'demo987', 'PASSWORD=<redacted>'],
      ['PASSWORD=a)', 'demo987', 'PASSWORD=<redacted>'],
      ['PASSWORD=}', 'demo987;exit 1', 'PASSWORD=<redacted>;exit 1'],
      ['--password a}', 'demo987', '--password <redacted>'],
      ['run --password a]', 'demo987', 'run --password <redacted>'],
      ['run --password a)', 'demo987', 'run --password <redacted>'],
      ['--token Bearer -', 'demo987', '--token <redacted>'],
      ['--token Bearer "x"', 'demo987', '--token <redacted>'],
      ['--token "x"', 'demo987', '--token <redacted>'],
      ['--token "x"', "'demo987'", '--token <redacted>'],
      [`--token "x"'"'`, `"'demo987'"'"''`, '--token <redacted>'],
      ["--token 'demo'\\", "''tail987'", '--token <redacted>'],
      ['run --token Bearer abc', ';exit 1', 'run --token <redacted>;exit 1'],
      ['WARN {"x":1\n{"stderr":"--token \\', '"x demo987\\""}', 'WARN {"x":1\n{"stderr":"--token \\"<redacted>\\""}'],
      ['Authorization: Token token=', '"demo987"', 'Authorization: <redacted>'],
      ['WARN {"stderr":"Authorization: Token token=\\', '"demo987\\""}', 'WARN {"stderr":"Authorization: <redacted>"}'],
      ['WARN {"stderr":"run --api-key demo987\\', 'nexit code 1"}', 'WARN {"stderr":"run --api-key <redacted>\\nexit code 1"}'],
      ['--refresh-', 'token demo987 --verbose', '--refresh-token <redacted> --verbose'],
      ['--token demo\\', ' tail987 --verbose --dry-run', '--token <redacted> --verbose --dry-run'],
      ['--token "', 'demo987', '--token <redacted>'],
      ['--token "x"', "'demo987\nexit code 1", '--token <redacted>\nexit code 1'],
      ['Token expired\n', 'exit code 1', 'Token expired\nexit code 1'],
      ['{"message":"Token ', 'expired","status":401}', '{"message":"Token expired","status":401}'],
      ['--token ', '-v --dry-run', '--token -v --dry-run'],
      ['Basic demo987\nAuthorization: Custom', 'Scheme xyz123', '<redacted>\nAuthorization: <redacted>'],
    ])('preserves stderr boundaries across chunks starting with %s', (first, last, expected) => {
      const settled = settleStderr(first, last);
      expect(settled?.content?.[0]?.text).toBe(expected);
      expect(settleStderr(expected)).toEqual(settled);
    });

    it('keeps the origin path marker stable in logs while native stderr hides the entire URL', () => {
      const chunks = ['https://x.test/a', '/b'];
      const safe = redactKernel(chunks.join(''), { urls: 'origin' });
      expect(safe).toBe('https://x.test/<path>');
      expect(redactKernel(safe, { urls: 'origin' })).toBe(safe);
      const settled = settleStderr(...chunks);
      expect(settled?.content?.[0]?.text).toBe('<url>');
      expect(settleStderr('<url>')).toEqual(settled);
    });

    it.each([
      ['{', ''],
      ['{"x":1\n', ''],
      ['[', ''],
      ['[', ']'],
    ])('redacts split stderr after 10,000 %s openers with %s closers', (opener, closer) => {
      const open = opener.repeat(10_000);
      const close = closer.repeat(10_000);
      const settled = settleStderr(open, '{"credentials":{"value":"demo', '987"}}', close);
      const expected = open + '{"credentials":"<redacted>"}' + close;
      expect(settled?.content?.[0]?.text).toBe(expected);
      expect(settleStderr(expected)).toEqual(settled);
    });

    it('preserves split stderr through 15 layers of stringified JSON', () => {
      const wrap = (stderr: string) => {
        for (let i = 0; i < 15; i++) stderr = JSON.stringify({ stderr });
        return stderr;
      };
      const raw = wrap('API Key: demo987\nexit code 1');
      const split = raw.indexOf('987');
      const settled = settleStderr(raw.slice(0, split), raw.slice(split));
      const expected = wrap('API Key: <redacted>\nexit code 1');
      expect(settled?.content?.[0]?.text).toBe(expected);
      expect(settleStderr(expected)).toEqual(settled);
    });

    it('settles 127 KiB of unpaired escaped quotes linearly without leaking or failing', () => {
      const stderr = Array.from({ length: 352 }, (_, i) => 'token=' + '\\'.repeat(2 * i + 1) + '"demo987')
        .join('\n').padEnd(127 * 1024, 'x');
      const expected = Array(352).fill('token=<redacted>').join('\n');
      const settled = settleStderr(stderr);
      expect(settled?.content?.[0]?.text).toBe(expected);
      expect(settleStderr(expected)).toEqual(settled);
    });

    it('preserves real stderr and appends stop without contradiction when breaker trips on native tool', () => {
      const rawError = 'bash: foo: command not found\nNext: a literal stderr line\nmore diagnostics\nexit code 2';
      const stop = 'bash has failed 2 times with identical arguments since it last succeeded. Do not send it again in this turn.';
      const settled = settleLaneToolResult({
        toolCall: { id: 'c-bash', name: 'bash' },
        args: { command: 'foo' },
        result: { content: [{ type: 'text', text: rawError }] },
        isError: true,
        options: {},
        gate: undefined,
        directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: 2, stop }) },
      });
      expect(settled?.content?.[0]?.text).toContain(rawError);
      expect(settled?.content?.[0]?.text).toContain(stop);
      expect(settled?.content?.[0]?.text).not.toMatch(/retry with updated/i);
    });
  });

  describe('4. Breaker contradiction, generation_not_started details, out_of_range bounds & transport hints', () => {
    it.each([true, undefined])('retains payment safety on the second generate failure (submissionStarted=%s)', (submissionStarted) => {
      const failures = createLaneRepeatedFailureTracker();
      const toolInput = createLaneToolInputBoundary({ failures, turn: createLaneTurnBudget(failures, undefined), specs: [] });
      const failure = laneFailureFromDecision({
        toolName: 'generate', code: 'generation_execution_failed', message: undefined,
        fallbackCode: 'tool_execution_failed', nextAction: '', submissionStarted,
      });
      const body = renderLaneToolFailure(failure);
      for (const id of ['first', 'second']) {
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
      const tracker = createLaneRepeatedFailureTracker();
      const boundary = createLaneToolInputBoundary({
        failures: tracker,
        turn: createLaneTurnBudget(tracker, undefined),
        specs: [],
      });
      const tools: Parameters<typeof boundary.wrap>[0] = [{
        name: 'demo_tool',
        parameters: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
      }];
      const wrapped = boundary.wrap(tools);
      let firstErr = '';
      let secondErr = '';
      try { wrapped[0]!.prepareArguments!({}); } catch (e) { firstErr = (e as Error).message; }
      try { wrapped[0]!.prepareArguments!({}); } catch (e) { secondErr = (e as Error).message; }
      expect(firstErr).toMatch(/call demo_tool again/i);
      expect(secondErr).toContain('Do not send it again in this turn');
      expect(secondErr).not.toMatch(/call demo_tool again/i);
    });

    it('replaces trailing Next action with stop in settleLaneToolResult when breaker trips', () => {
      const failure = toolArgumentsRejected('draft_shots', [{ path: 'shots.0', kind: 'invalid' }]);
      const body = renderLaneToolFailure(failure);
      rememberToolFailure('c1', failure);
      const stop = 'draft_shots has failed 2 times with identical arguments since it last succeeded. Do not send it again in this turn.';
      const settled = settleLaneToolResult({
        toolCall: { id: 'c1', name: 'draft_shots' },
        args: { shots: [] },
        result: { content: [{ type: 'text', text: body }] },
        isError: true,
        options: {},
        gate: undefined,
        directlyApplied: new Set(),
        toolInput: { settle: () => ({ consecutive: 2, stop }) },
      });
      expect(settled?.content?.[0]?.text).toContain('Validation failed for tool "draft_shots"');
      expect(settled?.content?.[0]?.text).toContain('Do not send it again in this turn');
      expect(settled?.content?.[0]?.text).not.toMatch(/call draft_shots again/i);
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
      const f = toolArgumentsRejected('draft_shots', [{ path: 'shots.0.x', kind: 'out_of_range', expected: '<= 10' }]);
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
