// Agent lane · 历史里每段对话叫什么：打开列表时从会话文件最前面读他说的第一句，只读不存。
import { open } from 'node:fs/promises';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { ignoreExpectedError } from '../shared/expectedError.js';
import { LANE_INPUT_TYPE, titleOfMessage } from '../shared/agentLane/laneInputMessage.js';

/** 第一句话在文件最前面几行；找到这里还没有就算没有，不把长对话整份读进来。 */
const OPENING_READ_BYTES = 256 * 1024;

/** 盘上一行 → 那条消息。认三种写法：现在的、以前自造角色 `nomi.input` 的、还没升级的 v4。 */
function messagesInLine(line: string): AgentMessage[] {
  const parsed = JSON.parse(line) as unknown;
  return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((write) => {
    const entry = write?.kind === 'entry' ? write.entry ?? write : write;
    if (entry?.type === 'custom_message') return [{ ...entry, role: 'custom' }];
    if (entry?.type !== 'message' || !entry.message) return [];
    return [entry.message.role === LANE_INPUT_TYPE
      ? { ...entry.message, role: 'custom', customType: LANE_INPUT_TYPE, details: entry.message.context }
      : entry.message];
  });
}

/** 他在这条对话里说的第一句话，读到就停。 */
export async function readOpeningWords(filePath: string): Promise<string | undefined> {
  let handle;
  try {
    handle = await open(filePath, 'r');
    for await (const line of handle.readLines({ start: 0, end: OPENING_READ_BYTES - 1, autoClose: false })) {
      for (const message of messagesInLine(line)) {
        const title = titleOfMessage(message);
        if (title !== undefined) return title;
      }
    }
  } catch (error) {
    // 读不出名字不该让整张列表打不开：这一行就叫「未命名对话」。
    ignoreExpectedError('lane-session-opening-words-unreadable', error);
  } finally {
    await handle?.close().catch(() => undefined);
  }
  return undefined;
}
