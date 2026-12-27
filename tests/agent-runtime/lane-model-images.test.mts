// 用户附的图发给模型之前先缩小；同一张图每一趟发出去的字节一样；素材原件不动。
// 只有远端模型是假的（真 HTTP 夹具），缩图、循环、会话落盘都是真的跑。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { fitModelImages } from '../../electron/agentLane/laneModelImages.mjs';
import { runLaneSingleShot } from '../../electron/agentLane/laneSingleShot.mjs';
import type { LaneComposerContext } from '../../electron/shared/agentLane/laneDesktopContracts.js';
import type { OpenLaneOptions } from '../../electron/agentLane/laneRuntimePort.js';
import { createLaneFixture } from './laneFixture.mjs';

/** 一张真的 PNG；`noisy` = 压不小的内容，和真产品照一样重。 */
function png(width: number, height: number, noisy: boolean): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.concat(Array.from({ length: height }, () =>
    Buffer.concat([Buffer.from([0]), noisy ? randomBytes(width * 3) : Buffer.alloc(width * 3, 0x7f)])));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

const image = (data: string, mimeType = 'image/png') => ({ type: 'image' as const, data, mimeType });
const heavy = png(900, 1200, true);
const said = (...content: Array<{ type: 'text'; text: string } | ReturnType<typeof image>>) => ({ messages: [{ role: 'user' as const, content, timestamp: 1 }] });
const fitted = async (...content: Parameters<typeof said>) => (await fitModelImages(said(...content))).messages[0].content as Parameters<typeof said>;

test('a heavy picture gets lighter, and is the same bytes every time it is sent', async () => {
  assert.ok(heavy.length > 3 * 1024 * 1024, 'the fixture is as heavy as a real product photo');
  const words = { type: 'text' as const, text: '换个背景' };
  const picture = image(heavy);
  const [first, second] = await Promise.all([fitted(words, picture), fitted(words, image(heavy))]);
  assert.deepEqual(first[0], words);
  const sent = first[1] as ReturnType<typeof image>;
  assert.ok(sent.data.length <= 1024 * 1024, `still ${sent.data.length} characters`);
  assert.notEqual(sent.data, '');
  assert.deepEqual(second, first);
  assert.equal(picture.data, heavy, 'the caller keeps the original');
});

test('a picture larger than the model can see is scaled down', async () => {
  const [sent] = await fitted(image(png(2600, 1300, false))) as [ReturnType<typeof image>];
  const bytes = Buffer.from(sent.data, 'base64');
  assert.equal(sent.mimeType, 'image/png');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [2000, 1000]);
});

test('small pictures, unreadable pictures and plain text go out untouched', async () => {
  const small = image(png(320, 200, false));
  const broken = image(Buffer.from('not a picture').toString('base64'));
  assert.deepEqual(await fitted(small, broken), [small, broken]);
  const words = { messages: [{ role: 'user' as const, content: '只有文字', timestamp: 1 }] };
  assert.deepEqual(await fitModelImages(words), words);
});

for (const door of ['conversation', 'single shot'] as const) {
  test(`${door}: the request on the wire carries the light picture`, async (t) => {
    const fixture = await createLaneFixture(t, [{ type: 'text', text: '好' }, { type: 'text', text: '好' }]);
    const context: LaneComposerContext = { approvalPolicy: { mode: 'request' } };
    const input: NonNullable<OpenLaneOptions['input']> = {
      capture: () => context, activate: () => undefined, rewritePayload: (payload) => payload,
      providerContent: async (message) => [{ type: 'text', text: message.content }, image(heavy)],
    };
    if (door === 'conversation') {
      const lane = await fixture.openLane({ ...fixture.options, input });
      await lane.execute({ kind: 'prompt', text: '第一句' });
      await lane.execute({ kind: 'prompt', text: '第二句' });
    } else {
      await runLaneSingleShot({ fetch: globalThis.fetch, model: fixture.options.model, prompt: '第一句', input });
    }
    const pictures = fixture.http.requests.map((request) => JSON.stringify(request.body).match(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g) ?? []);
    assert.equal(pictures[0].length, 1, 'the picture is sent');
    for (const url of pictures.flat()) {
      assert.ok(url.length < 1024 * 1024 + 64, `still ${url.length} characters`);
      assert.equal(url, pictures[0][0], 'every request sends the same bytes');
    }
    if (door === 'conversation') assert.equal(pictures[1].length, 2, 'the second request still shows the first picture');
  });
}
