import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { cleanupTestTemp, makeTempDirAsync } from '../../scripts/_test-temp.mjs';
import { join } from 'node:path';
import { test } from 'node:test';
import { laneTraceDirectory, writeLaneTrace, writeTraceFile } from '../../electron/agentLane/laneTrace.mjs';
import { openLaneSession } from '../../electron/agentLane/laneSession.mjs';

test('parallel legacy trace views publish and replace beyond MAX_PATH', { skip: process.platform !== 'win32' }, async t => {
  const parent = await makeTempDirAsync('nomi-trace-隔离-');
  t.after(() => cleanupTestTemp(parent));
  // Keep the same slug and session name as a real migration, regardless of how short TEMP is.
  const projectDir = join(parent, 'p'.repeat(Math.max(1, 97 - parent.length)));
  await mkdir(projectDir);
  const opened = await openLaneSession({ projectDir, laneName: `legacy-${'a'.repeat(32)}` });
  try {
    const directory = laneTraceDirectory(opened.session.metadata);
    const json = join(directory, 'trace.jsonl');
    const markdown = join(directory, 'trace.md');
    assert.ok(markdown.length + 41 >= 260, 'the shorter temporary sibling must also cross MAX_PATH');
    const writes = await Promise.allSettled([
      writeTraceFile(directory, 'trace.jsonl', 'previous'),
      writeTraceFile(directory, 'trace.md', 'previous'),
    ]);
    for (const result of writes) if (result.status === 'rejected') throw result.reason;
    assert.equal(await readFile(json, 'utf8'), 'previous');
    assert.equal(await readFile(markdown, 'utf8'), 'previous');

    assert.equal(await writeLaneTrace(opened.session), directory);
    assert.equal(await readFile(json, 'utf8'), '');
    assert.ok((await readFile(markdown, 'utf8')).includes(opened.session.metadata.id));
    assert.deepEqual((await readdir(directory)).sort(), ['trace.jsonl', 'trace.md']);
  } finally {
    await opened.release();
  }
});
