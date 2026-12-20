// 子进程停在审批卡或安全读的执行中，父进程收到会话 id 后用 SIGKILL 中断。
// 为什么必须是子进程：同一进程里第二次打开同一条会话会被 `laneSession.mts` 的单持有者
// 名单拦下；绕过它就等于测了一条生产走不到的路。真崩溃 = 进程没了、盘上有一个 open 的操作。
import { openLane } from '../../electron/agentLane/laneHost.mjs';
import { createDocumentLaneTools } from '../../electron/agentLane/laneDocumentTools.js';
import { createDocumentPort, LANE_SYSTEM_PROMPT, mustConfirm } from './laneFixture.mjs';

const [projectDir, baseURL, mode = 'approval-wait'] = process.argv.slice(2);
if (mode !== 'approval-wait' && mode !== 'safe-read') throw new Error('Unknown crash mode');
if (!projectDir || !baseURL) throw new Error('usage: stage3-probe-crash-child <projectDir> <baseURL>');

function parked() {
  process.stdout.write(`PARKED session=${lane.sessionId}\n`);
}

const tools = createDocumentLaneTools(createDocumentPort()).map(tool =>
  mode === 'safe-read' && tool.name === 'read_script'
    ? { ...tool, execute: () => new Promise<never>(() => parked()) }
    : tool,
);

const lane = await openLane({ fetch: globalThis.fetch,
  projectDir,
  systemPrompt: LANE_SYSTEM_PROMPT,
  model: { kind: 'openai-compatible', providerId: 'nomi-lane', modelId: 'chosen-model', baseURL, authType: 'api-key', apiKey: 'fixture-key' },
  tools,
  // 只要求文稿写入当场确认，安全读须进入执行阶段。
  approval: mustConfirm(),
});
if (mode === 'approval-wait') {
  lane.subscribe((projection) => {
    if (projection.pending) parked();
  });
}
void lane.execute({ kind: 'prompt', text: mode === 'safe-read' ? 'Read the script.' : 'Append something.' });
setInterval(() => {}, 60_000);
