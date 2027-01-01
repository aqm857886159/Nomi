// 说不准看不看得了图的型号：照发；只有请求本身被退回、且这次带了图，才不带图重发一次。
// 看不了图的型号：历史里的图发送前变占位字，换回看得见的图还在。只有远端是假的（真 HTTP 夹具）。
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createLaneFixture, readFixtureNativeEntries } from './laneFixture.mjs';
import type { FixtureReply } from './httpFixture.mjs';
import type { OpenLaneOptions } from '../../electron/agentLane/laneRuntimePort.js';
import type { NomiModelConfig } from '../../electron/shared/agentLane/laneModelConfig.js';

const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGOoxwEYhpYEADfzX0Hh3xezAAAAAElFTkSuQmCC';
const REFUSED: FixtureReply = { type: 'error', status: 400, message: 'this model does not take that part' };
const OK: FixtureReply = { type: 'text', text: '好' };

async function chat(t: TestContext, replies: FixtureReply[], modelId: string, imageInput: NomiModelConfig['imageInput'], { picture = true } = {}) {
  const fixture = await createLaneFixture(t, replies);
  const input: NonNullable<OpenLaneOptions['input']> = {
    capture: () => ({ approvalPolicy: { mode: 'request' } }), activate: () => undefined, rewritePayload: (payload) => payload,
    providerContent: async (message) => [{ type: 'text', text: message.content }, ...(picture && message.content.includes('图') ? [{ type: 'image' as const, data: PICTURE, mimeType: 'image/png' }] : [])],
  };
  const open = (model: Partial<NomiModelConfig> = {}) => fixture.openLane({ ...fixture.options, input,
    model: { ...fixture.options.model, modelId, imageInput, ...model } });
  /** 每个请求带没带图。 */
  const sentPictures = () => fixture.http.requests.map((request) => JSON.stringify(request.body).includes('data:image/'));
  const answers = async () => (await readFixtureNativeEntries(fixture.projectDir))
    .flatMap((entry) => entry.message?.role === 'assistant' ? [entry.message as { stopReason?: string; diagnostics?: { type: string }[] }] : []);
  const unseen = async () => (await answers()).map((answer) => answer.diagnostics?.some((d) => d.type === 'nomi.pictures-refused') ?? false);
  return { fixture, open, sentPictures, answers, unseen };
}

test('说不准的型号退了带图的请求：不带图重发一次，那句回答记下没看图，之后直接不带图', async (t) => {
  const { open, sentPictures, unseen } = await chat(t, [REFUSED, OK, OK, OK], 'refuses-pictures', 'unknown');
  const lane = await open();
  await lane.execute({ kind: 'prompt', text: '看看这张图' });
  assert.deepEqual(sentPictures(), [true, false]);
  assert.deepEqual(await unseen(), [true]);
  await lane.execute({ kind: 'prompt', text: '再看这张图' });
  assert.deepEqual(sentPictures(), [true, false, false], '记住了，不再带图碰一次壁');
  assert.deepEqual(await unseen(), [true, true], '又带了图，这句照样写明没看');
  await lane.execute({ kind: 'prompt', text: '接着说' });
  assert.deepEqual(await unseen(), [true, true, false], '这一句没带图，不写');
});

test('不带图重发也被退回：问题不在图上，照原样报错，下一句仍然带图', async (t) => {
  const { open, sentPictures, unseen } = await chat(t, [REFUSED, REFUSED, OK], 'refuses-anything', 'unknown');
  const lane = await open();
  await lane.execute({ kind: 'prompt', text: '看看这张图' }).catch(() => undefined);
  assert.deepEqual(sentPictures(), [true, false]);
  assert.deepEqual(await unseen(), [false]);
  await lane.execute({ kind: 'prompt', text: '接着说' });
  assert.equal(sentPictures()[2], true);
});

for (const [why, status] of [['钥匙不对', 401], ['欠费', 402], ['限流', 429], ['对面服务出错', 503]] as const) {
  test(`${why}（${status}）不算型号不收图：不撤图`, async (t) => {
    const failure: FixtureReply = { type: 'error', status, message: why };
    const { open, sentPictures, unseen } = await chat(t, Array.from({ length: 8 }, () => failure), `fails-${status}`, 'unknown');
    await (await open()).execute({ kind: 'prompt', text: '看看这张图' }).catch(() => undefined);
    assert.ok(sentPictures().length >= 1);
    assert.ok(sentPictures().every(Boolean), `撤了图：${sentPictures()}`);
    assert.ok((await unseen()).every((marked) => !marked));
  });
}

test('没带图的请求被退回、或目录说得准看得见的型号：都不重发', async (t) => {
  const plain = await chat(t, [REFUSED, OK], 'plain-words', 'unknown', { picture: false });
  await (await plain.open()).execute({ kind: 'prompt', text: '只有字' }).catch(() => undefined);
  assert.deepEqual(plain.sentPictures(), [false]);
  const sure = await chat(t, [REFUSED, OK], 'declared-vision', 'supported');
  await (await sure.open()).execute({ kind: 'prompt', text: '看看这张图' }).catch(() => undefined);
  assert.deepEqual(sure.sentPictures(), [true]);
});

test('聊到一半换成看不见的型号：历史里的图变占位字照常发，换回来图还在', async (t) => {
  const { open, sentPictures, fixture } = await chat(t, [OK, OK, OK], 'sees', 'supported');
  let lane = await open();
  await lane.execute({ kind: 'prompt', text: '第一张图' });
  await lane.close();
  lane = await open({ modelId: 'blind', imageInput: 'unsupported' });
  await lane.execute({ kind: 'prompt', text: '第二句' });
  await lane.close();
  lane = await open();
  await lane.execute({ kind: 'prompt', text: '第三句' });
  assert.deepEqual(sentPictures(), [true, false, true]);
  assert.match(JSON.stringify(fixture.http.requests[1]!.body), /image omitted/i);
});
