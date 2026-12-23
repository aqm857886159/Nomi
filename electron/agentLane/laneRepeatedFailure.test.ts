import { describe, expect, it } from 'vitest';
import {
  createLaneRepeatedFailureTracker,
  LANE_IDENTICAL_FAILURE_BLOCK,
  LANE_PROGRESSIVE_FAILURE_BLOCK,
} from './laneRepeatedFailure.mjs';

const WALL_FAILURE = { code: 'surface_port_stale' };

describe('lane repeated-failure tracker', () => {
  it('blocks after 2 identical failing calls or 5 progressive failing calls since last success, and says one more call ends the turn', () => {
    const identical = createLaneRepeatedFailureTracker();
    identical.note('read_script', true, WALL_FAILURE, { section: 1 });
    expect(identical.block('read_script')).toBeNull();
    identical.note('read_script', true, WALL_FAILURE, { section: 1 });
    const blockedIdentical = identical.block('read_script');
    expect(blockedIdentical?.reason).toMatch(new RegExp(`failed ${LANE_IDENTICAL_FAILURE_BLOCK} times with identical arguments`));
    expect(blockedIdentical?.reason).toMatch(/one more call to it ends this turn/);
    expect(blockedIdentical?.reason).toMatch(/after the user's next message/);

    const progressive = createLaneRepeatedFailureTracker();
    for (let index = 1; index < LANE_PROGRESSIVE_FAILURE_BLOCK; index += 1) {
      progressive.note('read_script', true, WALL_FAILURE, { section: index });
      expect(progressive.block('read_script')).toBeNull();
    }
    progressive.note('read_script', true, WALL_FAILURE, { section: LANE_PROGRESSIVE_FAILURE_BLOCK });
    const blocked = progressive.block('read_script');
    expect(blocked?.reason).toMatch(new RegExp(`failed ${LANE_PROGRESSIVE_FAILURE_BLOCK} times in a row since it last succeeded`));
    expect(blocked?.reason).toMatch(/one more call to it ends this turn/);
    expect(blocked?.reason).toMatch(/after the user's next message/);
    expect(blocked?.reason).not.toMatch(/cannot be done/);
    // 别的工具不受牵连。
    expect(progressive.block('write_script')).toBeNull();
  });

  // 同参连错 2 次立即止损；每次改换字段允许渐进纠错最多 5 次；自身成功一次清零。
  it('allows up to 5 progressive distinct-arg attempts while blocking after 2 identical failing calls, and clears only on own success', () => {
    const tracker = createLaneRepeatedFailureTracker();
    expect(tracker.note('draft_shots', true, { code: 'tool_arguments_invalid', issues: [{ path: 'shots.0.bogus_a' }] }, { a: 1 })).toBe(1);
    expect(tracker.note('draft_shots', true, { code: 'tool_arguments_invalid', issues: [{ path: 'shots.0.bogus_b' }] }, { a: 2 })).toBe(2);
    expect(tracker.block('draft_shots')).toBeNull();
    expect(tracker.note('draft_shots', true, { code: 'generation_input_invalid', issues: [{ path: 'parameters.resolution' }] }, { a: 3 })).toBe(3);
    expect(tracker.block('draft_shots')).toBeNull();
    expect(tracker.note('draft_shots', true, { code: 'generation_input_invalid', issues: [{ path: 'parameters.duration' }] }, { a: 4 })).toBe(4);
    expect(tracker.block('draft_shots')).toBeNull();
    expect(tracker.note('draft_shots', true, { code: 'generation_input_invalid', issues: [{ path: 'shots.0.kind' }] }, { a: 5 })).toBe(5);
    expect(tracker.block('draft_shots')).not.toBeNull();
    expect(tracker.note('draft_shots', false)).toBe(0);
    expect(tracker.block('draft_shots')).toBeNull();
  });

  // ── 2026-09-22 · 三条都来自 docs/evidence/2026-09-21-askback-real-model 的真实轨迹 ──

  it('A6：同一个错的正文每次长得不一样（id / 镜头数 / 字段值），同参 2 次即拦、计数不归零', () => {
    const tracker = createLaneRepeatedFailureTracker();
    const wall = { code: 'generation_input_invalid', issues: [{ path: 'shots.0.prompt' }] };
    expect(tracker.note('draft_shots', true, wall, { shots: [{ prompt: '' }] })).toBe(1);
    expect(tracker.note('draft_shots', true, wall, { shots: [{ prompt: '' }] })).toBe(2);
    expect(tracker.block('draft_shots'), '两次同参连败还不拦 = 死循环白烧请求').not.toBeNull();
  });

  it('A3：换个工具不该把上一个工具的连败冲掉（那 27 次就是在三个工具之间来回）', () => {
    const tracker = createLaneRepeatedFailureTracker();
    const wall = { code: 'generation_input_invalid' };
    tracker.note('draft_shots', true, wall, { same: true });
    tracker.note('generate', true, { code: 'generation_approval_unavailable' });
    expect(tracker.note('draft_shots', true, wall, { same: true })).toBe(2);
    expect(tracker.block('draft_shots')).not.toBeNull();
  });

  it('A3 seq 30：一次无关的读成功，不证明那条连败结束了', () => {
    const tracker = createLaneRepeatedFailureTracker();
    const wall = { code: 'generation_input_invalid' };
    tracker.note('draft_shots', true, wall, { same: true });
    tracker.note('list_models', false);
    expect(tracker.note('draft_shots', true, wall, { same: true }),
      'list_models 成功把 draft_shots 的连撞抹平了——真机上它正是这么逃掉熔断的').toBe(2);
    expect(tracker.block('draft_shots')).not.toBeNull();
    // 阳性对照：draft_shots **自己**成功了，它自己的连败才归零。
    tracker.note('draft_shots', false);
    expect(tracker.block('draft_shots')).toBeNull();
  });

  // 2026-09-17：用户照着 Agent 的建议去点开文稿页也救不回来——熔断只认工具结果。现在用户再说一句话就解除。
  it('a new user message resets the streak so the tool can be tried again', () => {
    const tracker = createLaneRepeatedFailureTracker();
    for (let index = 0; index < LANE_PROGRESSIVE_FAILURE_BLOCK; index += 1) tracker.note('read_script', true, WALL_FAILURE);
    expect(tracker.block('read_script')).not.toBeNull();
    tracker.reset();
    expect(tracker.block('read_script')).toBeNull();
    // 阳性对照：解除后再撞满，照样拦。
    for (let index = 0; index < LANE_PROGRESSIVE_FAILURE_BLOCK; index += 1) tracker.note('read_script', true, WALL_FAILURE);
    expect(tracker.block('read_script')).not.toBeNull();
  });

  // ── 2026-09-21 撞满转提问 ──────────────────────────────────────────────

  it('三振/撞限之后点名 ask_user，并把上次拒收给的合法值当成选项交出去', () => {
    const tracker = createLaneRepeatedFailureTracker();
    for (let index = 0; index < LANE_IDENTICAL_FAILURE_BLOCK; index += 1) {
      tracker.note('draft_shots', true, ['9:16', '16:9', '1:1'], { same: true });
    }
    const blocked = tracker.block('draft_shots');
    expect(blocked?.reason).toMatch(/ask_user/);
    expect(blocked?.reason).toMatch(/9:16, 16:9, 1:1/);
  });

  it('没拿到合法值时也要点名 ask_user，只是不编造选项', () => {
    const tracker = createLaneRepeatedFailureTracker();
    for (let index = 0; index < LANE_IDENTICAL_FAILURE_BLOCK; index += 1) {
      tracker.note('read_script', true, WALL_FAILURE, { same: true });
    }
    const blocked = tracker.block('read_script');
    expect(blocked?.reason).toMatch(/ask_user/);
    expect(blocked?.reason).toMatch(/two to four answers/);
  });

  it('exhausted() 只在真的撞满之后才说话——没撞满时那张卡不该盖「试了 N 次」', () => {
    const tracker = createLaneRepeatedFailureTracker();
    expect(tracker.exhausted()).toBeUndefined();
    tracker.note('draft_shots', true, ['9:16', '16:9'], { step: 1 });
    tracker.note('draft_shots', true, ['9:16', '16:9'], { step: 2 });
    expect(tracker.exhausted(), '渐进纠错才两次就盖上「试了 N 次」是提前掐断').toBeUndefined();
    tracker.note('draft_shots', true, ['9:16', '16:9'], { step: 2 });
    expect(tracker.exhausted()).toEqual({ attempts: 3, allowed: ['9:16', '16:9'] });
    // 用户又说了一句话 = 回合边界：这一条和 block() 用的是同一个归零点，不许各归各的。
    tracker.reset();
    expect(tracker.exhausted()).toBeUndefined();
  });

  it('exhausted() keeps blocked tool A attribution when unblocked tool B fails next, and falls back when newer blocked tool C succeeds', () => {
    const tracker = createLaneRepeatedFailureTracker();
    tracker.note('draft_shots', true, ['9:16', '16:9'], { same: true });
    tracker.note('draft_shots', true, ['9:16', '16:9'], { same: true });
    expect(tracker.exhausted()).toEqual({ attempts: 2, allowed: ['9:16', '16:9'] });

    // An unrelated single failure on another tool must not erase draft_shots's exhausted attribution.
    tracker.note('generate', true, WALL_FAILURE, { once: true });
    expect(tracker.exhausted()).toEqual({ attempts: 2, allowed: ['9:16', '16:9'] });

    // If a second tool also trips and later succeeds, attribution returns to draft_shots.
    tracker.note('read_script', true, ['part-1'], { part: 1 });
    tracker.note('read_script', true, ['part-1'], { part: 1 });
    expect(tracker.exhausted()).toEqual({ attempts: 2, allowed: ['part-1'] });
    tracker.note('read_script', false);
    expect(tracker.exhausted()).toEqual({ attempts: 2, allowed: ['9:16', '16:9'] });

    // Once draft_shots itself succeeds, exhausted() clears.
    tracker.note('draft_shots', false);
    expect(tracker.exhausted()).toBeUndefined();
  });
});
