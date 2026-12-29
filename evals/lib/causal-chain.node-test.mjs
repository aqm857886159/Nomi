import test from "node:test";
import assert from "node:assert/strict";
import { judgeChain, loadJudgeConfig, scoreLinks } from "./judge.mjs";
import { causalFixtures } from "../datasets/causal-chain.mjs";

const live = process.env.NOMI_CAUSAL_JUDGE_LIVE === "1";

function linksFor(labels) {
  return labels.map((label, i) => ({
    from: i + 1,
    to: i + 2,
    label,
    reason: `Fixture transition ${i + 1}`,
  }));
}

const expectedScores = [1, 1, 1, 0, 0, 0.5];

for (const [i, fixture] of causalFixtures.entries()) {
  test(`causal scoring: ${fixture.id}`, () => {
    const result = scoreLinks(linksFor(fixture.labels), fixture.beats.length);
    assert.equal(result.score, expectedScores[i]);
    assert.equal(result.pass, fixture.id.startsWith("positive-"));
    assert.equal(result.links.length, fixture.beats.length - 1);
  });

  test(`causal semantics: ${fixture.id}`, { skip: !live }, async () => {
    const cfg = loadJudgeConfig();
    assert.ok(cfg, "Missing evals/judge.config.json");
    const result = await judgeChain(cfg, fixture.beats);
    assert.deepEqual(result.links.map((l) => l.label), fixture.labels);
    assert.equal(result.score, expectedScores[i]);
    assert.equal(result.pass, fixture.id.startsWith("positive-"));
  });
}

test("reject malformed transition evidence", () => {
  const valid = linksFor(["BECAUSE", "BECAUSE"]);
  for (const invalid of [
    [],
    valid.slice(0, 1),
    [valid[0], valid[0]],
    [...valid].reverse(),
    [valid[0], { ...valid[1], label: "MAYBE" }],
    [valid[0], { ...valid[1], reason: " " }],
    [valid[0], { ...valid[1], to: 4 }],
  ]) {
    assert.throws(() => scoreLinks(invalid, 3), /causal/);
  }
});

test("empty or incomplete narratives cannot pass", async () => {
  for (const beats of [[], ["One beat"], ["A", " "]]) {
    const result = await judgeChain(null, beats);
    assert.equal(result.pass, false);
    assert.equal(result.score, 0);
  }
});
