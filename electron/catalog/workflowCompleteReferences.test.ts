import { expect, it } from 'vitest';
import { analyzeComfyWorkflow, buildImportedWorkflow, buildComfyImportModelMapping, capabilityDraftForImportedWorkflow, type WorkflowBinding } from './comfyuiWorkflowImport';
import { bodyReferencedParamKeys } from './paramTranslate';
import { modeSlotReach } from './referenceReachability';
import { projectDeclaredModel } from '../providerAdapter/promotionMeta';
import { buildHttpRequest, buildTemplateContext } from '../ai/requestPipeline';
import type { Mapping, Model } from './types';
import { archetypeModeArraySlots } from '../../src/workbench/generationCanvas/nodes/controls/archetypeMeta';
import { enModelDisplayText } from '../../src/i18n/locales/modelDisplayText';

it('projects every image, video and audio binding through existing array slots and indexed node inputs', () => {
  const graph = {
    'a': { class_type: 'LoadImage', inputs: { image: 'a.png' } }, 'b': { class_type: 'LoadImage', inputs: { image: 'b.png' } },
    'v': { class_type: 'LoadVideo', inputs: { file: 'a.mp4' } }, 's': { class_type: 'LoadAudio', inputs: { audio: 'a.wav' } },
    'o': { class_type: 'VHS_VideoCombine', inputs: { images: ['a', 0], frame_rate: 24 } },
  };
  const binding: WorkflowBinding = { images: [
    { nodeId: 'a', inputKey: 'image', paramKey: 'input_a', label: 'A', mediaKind: 'image' },
    { nodeId: 'b', inputKey: 'image', paramKey: 'input_b', label: 'B', mediaKind: 'image' },
    { nodeId: 'v', inputKey: 'file', paramKey: 'input_v', label: 'Video', mediaKind: 'video' },
    { nodeId: 's', inputKey: 'audio', paramKey: 'input_s', label: 'Audio', mediaKind: 'audio' },
  ], outputNodeId: 'o', outputKind: 'video' };
  const built = buildComfyImportModelMapping(buildImportedWorkflow(graph, binding), { modelKey: 'opaque', labelZh: 'Opaque' });
  const draft = capabilityDraftForImportedWorkflow(built.model as Model, built.mapping as Mapping);
  const projected = projectDeclaredModel(draft, 'any-connection');
  const mode = projected.contract!.modes[0];
  expect(bodyReferencedParamKeys(projected.mappings[0].create!.body)).toContain('referenceAudioUrls');
  expect(mode.slots.map(s => [s.kind, s.min, s.max])).toEqual([['image_ref', 2, 2], ['video_ref', 1, 1], ['audio_ref', 1, 1]]);
  expect(archetypeModeArraySlots(mode)).toHaveLength(3);
  for (const slot of mode.slots) expect(enModelDisplayText[slot.label], slot.kind).toBeTruthy();
  const context = buildTemplateContext({ request: { prompt: '' }, params: { referenceImages: ['a.png', 'b.png'], referenceVideoUrls: ['v.mp4'], referenceAudioUrls: ['s.wav'] }, model: {}, modelKey: 'opaque', apiKey: '' });
  const request = buildHttpRequest({ baseUrl: 'http://127.0.0.1:8188', authType: 'none', apiKey: '', context, operation: projected.mappings[0].create! });
  expect((request.body as { prompt: unknown }).prompt).toMatchObject({ a: { inputs: { image: 'a.png' } }, b: { inputs: { image: 'b.png' } }, v: { inputs: { file: 'v.mp4' } }, s: { inputs: { audio: 's.wav' } } });
  draft.modes[0].referenceParam = undefined;
  expect(() => projectDeclaredModel(draft, 'any-connection')).toThrow(/referenceParam/);
});

it('keeps all three image inputs and the video input reachable alongside a scalar frame rate', () => {
  const graph = {
    '1': { class_type: 'LoadImage', inputs: { image: 'red.png' } },
    '2': { class_type: 'LoadImage', inputs: { image: 'green.png' } },
    '3': { class_type: 'LoadImage', inputs: { image: 'blue.png' } },
    '4': { class_type: 'CreateVideo', inputs: { images: ['10', 0], fps: 24 } },
    '5': { class_type: 'SaveVideo', inputs: { video: ['4', 0] } },
    '6': { class_type: 'LoadVideo', inputs: { file: 'source.mp4' } },
    '7': { class_type: 'GetVideoComponents', inputs: { video: ['6', 0] } },
    '8': { class_type: 'ImageBatch', inputs: { image1: ['1', 0], image2: ['2', 0] } },
    '9': { class_type: 'ImageBatch', inputs: { image1: ['8', 0], image2: ['3', 0] } },
    '10': { class_type: 'ImageBatch', inputs: { image1: ['9', 0], image2: ['7', 0] } },
  };
  const binding = { ...analyzeComfyWorkflow(graph).suggested, params: [
    { nodeId: '4', inputKey: 'fps', paramKey: 'comfy_n4_fps', label: 'FPS', type: 'number' as const, default: 24 },
  ] };
  const built = buildComfyImportModelMapping(buildImportedWorkflow(graph, binding), { modelKey: 'multiref', labelZh: 'Multiref' });
  const draft = capabilityDraftForImportedWorkflow(built.model as Model, built.mapping as Mapping);
  const { contract, mappings } = projectDeclaredModel(draft, 'comfyui-local');
  const body = mappings[0].create!.body;
  const slots = contract!.modes[0].slots;
  expect(slots.map(({ inputKey, min, max }) => [inputKey, min, max])).toEqual([
    ['referenceImages', 3, 3], ['referenceVideoUrls', 1, 1],
  ]);
  expect(bodyReferencedParamKeys(body).sort()).toEqual(['comfy_n4_fps', 'referenceImages', 'referenceVideoUrls']);
  expect(modeSlotReach(slots, body)).toEqual(['full', 'full']);
  expect(contract!.modes[0].promptRequired).toBe(false);
});

it('ignores nested object fields when identifying parameter keys', () => {
  expect(bodyReferencedParamKeys('{{request.params.foo.bar}}')).toEqual([]);
});
