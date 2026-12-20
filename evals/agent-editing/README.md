# A0 Agent editing evaluation

[Mac1 approval](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7879753848) · [Task families](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7879561347)

Run from the repository root with Node 22 and the repository dependencies. The fast path can also read an existing sibling dependency tree through `NODE_PATH`.

```sh
node --test --test-reporter=spec evals/agent-editing/score.node-test.mjs
node evals/agent-editing/run.mjs --dry-run
node evals/agent-editing/run.mjs --dry-run --stage smoke --single-cap-usd .38 --stage-cap-usd .50
```

Each trial gets a new project and copies of both registered videos and the repository narration. T02 trims the first eight seconds to three. T11 shortens the last shot before exporting so an unchanged project cannot pass. Its check counts decoded frames and inspects dimensions, duration, frame rate and audio presence. It cannot infer picture quality or audible content. Only N01 and N02 inspect the response, using targeted question and missing-file patterns.

## Reading the evidence

- `--dry-run` uses the production schema, edit kernel and revision function with simulated approval, receipt and undo observations. Each mode intentionally produces seven passes, five no-ops, a denied T05 and an invalid T11 export. The runner checks this distribution by task. These counts measure the fixture.
- `--dry-run --ui` uses an already built Electron app and loopback dialogue. Use `--approval-mode request` or `--approval-mode direct` for one mode. The resident composer uses the host default `agent`. The plan card currently omits “allow session” despite `allowReuse: true`. Each observed card records the available controls and the actual allow-once click. Plan approval counts exclude the mode switch.
- Each run writes a unique directory under `artifacts/agent-editing/`. Use `report.json` for totals, models, replacements, click counts and the micro-USD ledger. Per-case files include tool calls, snapshots before and after, receipt visibility, undo readback and export metadata. A halted run is incomplete.

## Live stages

Live runs always use Electron. Media generation stays on the local fixture. Only the selected text model can reach the external chat endpoint through the metered relay. Supply `NOMI_SPEND_OK=1`, `APIMART_API_KEY` and, for full, `DEEPSEEK_API_KEY` from a protected environment. Pass `--rates <file>` with a JSON object containing `date` (current UTC YYYY-MM-DD) and one `provider/modelKey` entry per selected model. Each entry needs positive numeric `input` and `output` USD per million tokens, checked that day and covering the highest applicable tiers including cache writes. Keep the file outside the repository. The ledger prices reported token counts conservatively, without cache discounts.

1. `--stage smoke` uses the APIMart default in request mode for T02, T07 and N01. Inspect and report per-task spend first.
2. `--stage full --smoke-report <report.json>` requires the completed live smoke on the same commit and a successful approved T02. It runs three models × two modes × fourteen tasks. For rate limits or missing tool support, use `--fallback <primary-modelKey>` to record an explicit same-class replacement.

The single-task and stage flags only lower limits. Each text request reserves against the remaining $0.38 per task and $0.50 smoke or $10 full. Missing usage or a reservation overrun stops the run. Limits apply per invocation. Account for any earlier charges before restarting with a reduced stage cap.
