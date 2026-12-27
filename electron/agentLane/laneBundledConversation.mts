import { assistant } from './laneLegacyImportPlan.mjs';
import { openLaneSession } from './laneSession.mjs';
import type { SeedBundledConversation } from '../shared/agentLane/bundledConversationContract.js';

/**
 * 把随项目带来的对话写成这个项目自己的一条普通会话，之后读、删、接着聊都和别的会话一样。
 * 没有模型调用，所以用量是零，面板不会写「已用」。中途断了再来，接着已写下的那句往后补。
 */
export const seedBundledConversation: SeedBundledConversation = async ({ projectDir, laneName, turns }) => {
  const { session, release } = await openLaneSession({ projectDir, laneName });
  try {
    const written = session.entries().filter((entry) => entry.type === 'message').length;
    const startedAt = Date.now();
    for (const [index, turn] of turns.entries()) {
      if (index < written) continue;
      const content = [{ type: 'text' as const, text: turn.text }];
      const timestamp = startedAt + index;
      await session.appendMessage(turn.role === 'user' ? { role: 'user', content, timestamp } : assistant(content, timestamp));
    }
  } finally {
    await release();
  }
};
