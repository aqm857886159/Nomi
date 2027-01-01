import { describe, expect, it } from 'vitest';
import { isParamValueAllowed } from './paramConstraints';
import { imageOutputCount } from '../modelArchetypes/imageOutputCount';
import { HAILUO_2_3_ARCHETYPE } from './hailuo23';
import { MINIMAX_H3_APIMART_ARCHETYPE } from './minimaxH3Apimart';
import { MINIMAX_H3_METASO_ARCHETYPE } from './minimaxH3Metaso';
import { MINIMAX_H3_MAX_ARCHETYPE } from './minimaxH3Max';
import { KLING_4_FLASH_ARCHETYPE } from './kling4Flash';
import { VEO_3_1_ARCHETYPE } from './veo31';
import { seedAudioGenerateParams } from '../audioCapabilities/seedAudio15WireFacts';
import { resolveParameterBounds, constrainParameterControls, normalizeConditionalParameters, remainingReferenceCapacity, validateModeConstraints, variantAllowsMode } from './crossFieldConstraints';

describe('cross-field capability constraints', () => {
  it.each(MINIMAX_H3_METASO_ARCHETYPE.modes)('$id: 秘塔 H3 换到 2K 取最近时长，缺省仍用原值', ({ params }) => {
    const original = Object.freeze({ resolution: '480p', duration: 20 });
    expect(normalizeConditionalParameters(params, original)).toBe(original);
    const edited = { ...original, resolution: '2K' };
    const result = normalizeConditionalParameters(params, edited);
    expect(result).toEqual({ resolution: '2K', duration: 15 });
    expect(edited.duration).toBe(20);
    expect(normalizeConditionalParameters(params, result)).toBe(result);
    expect(normalizeConditionalParameters(params, { resolution: '2K' })).toEqual({ resolution: '2K' });
    const seconds = (resolution: string) => constrainParameterControls(params, { resolution }).find(p => p.key === 'duration')!;
    expect(seconds('2K')).toMatchObject({ min: 4, max: 15, step: 1, defaultValue: 4, options: [] });
    expect(seconds('480p')).toMatchObject({ min: 4, max: 30, step: 1, options: [] });
    expect(isParamValueAllowed(seconds('2K'), 15)).toBe(true);
    expect(isParamValueAllowed(seconds('2K'), 15.5)).toBe(false);
    expect(isParamValueAllowed(seconds('2K'), 10.5)).toBe(false);
    expect(isParamValueAllowed(seconds('480p'), 30)).toBe(true);
  });
  it('已占的参考槽收窄张数上限，无可用张数就不能发出', () => {
    const controls = [{ ...imageOutputCount(14), sharedSlotBudget: { slot: 'image_ref' as const, max: 15 } }];
    expect(constrainParameterControls(controls, {}, { image_ref: 12 })[0]).toMatchObject({ min: 1, max: 3, options: [] });
    expect(resolveParameterBounds(controls, { n: 14 }, { image_ref: 12 }).params.n).toBe(3);
    expect(resolveParameterBounds(controls, { n: 1 }, { image_ref: 15 }).unavailable).toBe('n');
  });
  it('删除视频时同步关闭成片开关，保留有视频时的选择', () => {
    const original = { include_video: true };
    expect(normalizeConditionalParameters(seedAudioGenerateParams(), original, { video_ref: 1 })).toBe(original);
    expect(normalizeConditionalParameters(seedAudioGenerateParams(), original, {})).toEqual({ include_video: false });
  });
  it('上游参数调整后重新算下游，选项全部不可用时不能用默认档替代', () => {
    const range = { type: 'select' as const, label: '时长', options: [10, 15, 20].map(value => ({ value, label: String(value) })) };
    const controls = [
      { ...range, key: 'b', optionConstraints: [{ when: { key: 'a', value: 15 }, values: [10] }] },
      { ...range, key: 'a', options: range.options.slice(0, 2) },
    ];
    const result = resolveParameterBounds(controls, { a: 17, b: 20 });
    expect(result.params).toEqual({ a: 15, b: 10 });
    expect(result.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'a', from: 17, to: 15 }),
      expect.objectContaining({ key: 'b', from: 20, to: 10 }),
    ]));
    expect(resolveParameterBounds(controls, result.params, undefined, 'all', key => key !== 'a').unavailable).toBe('a');
  });
  it.each(HAILUO_2_3_ARCHETYPE.modes)('$id rejects 1080p + 10 seconds and narrows options', (mode) => {
    const values = { resolution: '1080p', duration: 10 };
    expect(constrainParameterControls(mode.params, values).find(p => p.key === 'duration')?.options.map(o => o.value)).toEqual([6]);
    expect(normalizeConditionalParameters(mode.params, values)).toEqual({ resolution: '1080p', duration: 6 });
    const frame = { first_frame: 1 };
    expect(validateModeConstraints(mode, values, frame)?.kind).toBe('parameter');
    expect(validateModeConstraints(mode, { resolution: '768p', duration: 10 }, frame)).toBeNull();
    expect(validateModeConstraints(mode, { resolution: '1080p', duration: 6 }, frame)).toBeNull();
  });
  it('enforces aggregate counts at 12 across all three media types', () => {
    const mode = MINIMAX_H3_APIMART_ARCHETYPE.modes.find(m => m.id === 'ref')!;
    expect(remainingReferenceCapacity(mode, { image_ref: 9, video_ref: 3 })).toBe(0);
    expect(validateModeConstraints(mode, { image_urls: Array(9).fill('i'), video_urls: Array(3).fill('v'), audio_urls: ['a'] })?.kind).toBe('references');
    expect(validateModeConstraints(mode, { image_urls: Array(6).fill('i'), video_urls: Array(3).fill('v'), audio_urls: Array(3).fill('a') })).toBeNull();
  });
  it('uses facts for unrelated controls, defaults and reference keys after serialization', () => {
    const mode = JSON.parse(JSON.stringify({ ...HAILUO_2_3_ARCHETYPE.modes[0], maxTotalReferences: 2,
      slots: [{ kind: 'video_ref', inputKey: 'clips', max: 3, min: 0 }],
      params: [{ key: 'quality', type: 'select', options: [{ value: 'high', label: 'high' }], defaultValue: 'high' },
        { key: 'frames', type: 'select', options: [{ value: 4, label: '4' }, { value: 8, label: '8' }], defaultValue: 8,
          optionConstraints: [{ when: { key: 'quality', value: 'high' }, values: [4] }] }] }));
    expect(normalizeConditionalParameters(mode.params, { frames: '8' })).toEqual({ frames: 4 });
    expect(validateModeConstraints(mode, { clips: ['a', 'b', 'c'], frames: 4 })?.kind).toBe('references');
    expect(constrainParameterControls(mode.params, {})[1].defaultValue).toBe(4);
  });
});

describe('输入核对：槽下限、requiresAnyOf、slotEmpty（2026-11-14）', () => {
  const kling = (id: string) => KLING_4_FLASH_ARCHETYPE.modes.find(m => m.id === id)!;
  const h3max = MINIMAX_H3_MAX_ARCHETYPE.modes.find(m => m.id === 'ref')!;

  it('槽下限：编辑 / 续写没有源视频 → slotMissing；有就放行', () => {
    expect(validateModeConstraints(kling('edit'), {}, { image_ref: 1 })).toEqual({ kind: 'slotMissing', slot: 'video_ref' });
    expect(validateModeConstraints(kling('extend'), {}, {})).toEqual({ kind: 'slotMissing', slot: 'video_ref' });
    expect(validateModeConstraints(kling('edit'), {}, { video_ref: 1 })).toBeNull();
    expect(validateModeConstraints(kling('i2v'), {}, {})).toEqual({ kind: 'slotMissing', slot: 'first_frame' });
  });
  it('requiresAnyOf：H3-Max 只放音频 → companionMissing；配图或配视频放行；不放音频不判', () => {
    expect(validateModeConstraints(h3max, {}, { audio_ref: 1 })).toEqual({ kind: 'companionMissing', slot: 'audio_ref', companions: ['image_ref', 'video_ref'] });
    expect(validateModeConstraints(h3max, {}, { audio_ref: 1, image_ref: 1 })).toBeNull();
    expect(validateModeConstraints(h3max, {}, { audio_ref: 1, video_ref: 1 })).toBeNull();
    expect(validateModeConstraints(h3max, {}, {})).toBeNull();
  });
  it('slotEmpty：可灵参考没有视频时 origin → optionNeedsSlot；auto 放行；有视频 origin 放行', () => {
    expect(validateModeConstraints(kling('ref'), { audio_setting: 'origin' }, { image_ref: 1 })).toEqual({ kind: 'optionNeedsSlot', key: 'audio_setting', value: 'origin', slot: 'video_ref' });
    expect(validateModeConstraints(kling('ref'), { audio_setting: 'auto' }, { image_ref: 1 })).toBeNull();
    expect(validateModeConstraints(kling('ref'), { audio_setting: 'origin' }, { image_ref: 1, video_ref: 1 })).toBeNull();
  });
  it('面板收窄：给了计数且没视频 → 选项只剩 auto、存值 origin 修回 auto；不给计数（看不到输入）不收窄', () => {
    const params = kling('ref').params;
    const audio = (counts?: Parameters<typeof constrainParameterControls>[2]) =>
      constrainParameterControls(params, { audio_setting: 'origin' }, counts).find(p => p.key === 'audio_setting')!.options.map(o => o.value);
    expect(audio({ image_ref: 1 })).toEqual(['auto']);
    expect(audio({ image_ref: 1, video_ref: 1 })).toEqual(['auto', 'origin']);
    expect(audio()).toEqual(['auto', 'origin']);
    expect(normalizeConditionalParameters(params, { audio_setting: 'origin' }, { image_ref: 1 })).toMatchObject({ audio_setting: 'auto' });
    expect(normalizeConditionalParameters(params, { audio_setting: 'origin' }, { video_ref: 1 })).toMatchObject({ audio_setting: 'origin' });
  });
});

describe('Veo 3.1 Lite 门控与 GIF 分辨率互斥（2026-12-25）', () => {
  const t2v = VEO_3_1_ARCHETYPE.modes.find(m => m.id === 't2v')!;
  const lite = VEO_3_1_ARCHETYPE.variants!.find(v => v.id === 'lite')!;
  const quality = VEO_3_1_ARCHETYPE.variants!.find(v => v.id === 'quality')!;
  const fast = VEO_3_1_ARCHETYPE.variants!.find(v => v.id === 'fast')!;

  it('lite 仅允许 t2v（含 veo3.1-lite-ext），quality 排除 reference，fast 保持全三模式', () => {
    expect(variantAllowsMode(lite, 't2v')).toBe(true);
    expect(variantAllowsMode(lite, 'reference')).toBe(false);
    expect(variantAllowsMode(lite, 'frame')).toBe(false);
    expect(lite.identifierPatterns).toContain('veo3.1-lite-ext');
    expect(variantAllowsMode(quality, 't2v')).toBe(true);
    expect(variantAllowsMode(quality, 'frame')).toBe(true);
    expect(variantAllowsMode(quality, 'reference')).toBe(false);
    expect(variantAllowsMode(fast, 'reference')).toBe(true);
    expect(variantAllowsMode(fast, 'frame')).toBe(true);
  });

  it('enable_gif=true 时仅允许 720p，拒绝 1080p 与 4k', () => {
    expect(constrainParameterControls(t2v.params, { enable_gif: true }).find(p => p.key === 'resolution')?.options.map(o => o.value)).toEqual(['720p']);
    expect(validateModeConstraints(t2v, { enable_gif: true, resolution: '1080p' })?.kind).toBe('parameter');
    expect(validateModeConstraints(t2v, { enable_gif: true, resolution: '4k' })?.kind).toBe('parameter');
    expect(validateModeConstraints(t2v, { enable_gif: true, resolution: '720p' })).toBeNull();
    expect(validateModeConstraints(t2v, { enable_gif: false, resolution: '4k' })).toBeNull();
  });
});
