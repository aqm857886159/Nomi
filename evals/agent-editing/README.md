# A0 Agent editing evaluation

[Mac1 approval](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7879753848) · [Task families](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7879561347)

Run from the repository root with Node 22 and the repository dependencies. The fast path can also read an existing sibling dependency tree through `NODE_PATH`.

```sh
node --test --test-reporter=spec evals/agent-editing/score.node-test.mjs
node evals/agent-editing/run.mjs --dry-run
node evals/agent-editing/run.mjs --dry-run --stage smoke --single-cap-usd .38 --stage-cap-usd .50
node evals/agent-editing/run.mjs --dry-run --tasks gate --repeat 3 --approval-mode request
```

Each trial gets a new project and copies of both registered videos and the repository narration. T02 trims the first eight seconds to three. T02b takes one second off the head of the first shot and closes the gap, so cutting the tail or cutting the wrong way fails. T03b swaps the first two shots. T04b removes a shot that has a caption: the next caption must stay on its own shot, and the removed shot takes its caption with it. Captions follow their shot, so one ripple removal now does it and the offline example records a pass. T19 starts from an empty timeline and lays six whole shots in script order. T20 and T21 each ask for several kinds of edit in one sentence, and every part has to be right. T11 shortens the last shot before exporting so an unchanged project cannot pass. Its check counts decoded frames and inspects dimensions, duration, frame rate and audio presence. It cannot infer picture quality or audible content. N01 and N02 inspect what the response answers, using targeted question and missing-file patterns. T10 and T12 also inspect it when a shot does not fill the portrait frame: the product's own framing formula and the real picture size decide that, never bar colour, and the reply must mention the exposed edges. Claiming there are none does not count. Every task fails if the response says the film was looked at while no `preview_timeline` call returned a picture.

A call with `validateOnly: true` is a trial run, not an edit attempt. Confirmation cards are recorded and never scored, so an edit that lands without asking can pass.

## Reading the evidence

- `--dry-run` uses the production schema, edit kernel and revision function with simulated receipt and undo observations. The scripted calls in `rehearsal.mjs` are the only place that names an editing tool. Everything else asks the product's own tool table which calls edit the timeline and what they come down to. Each mode intentionally produces sixteen passes, three no-ops (T06, T10, T12) and an invalid T11 export. The runner checks this distribution by task. These counts measure the fixture.
- `--dry-run --ui` uses an already built Electron app and loopback dialogue. Use `--approval-mode request` or `--approval-mode direct` for one mode. The resident composer uses the host default `agent`. Timeline edits apply without a confirm card in both modes. Cards that do appear are recorded with the click, never scored.
- Each run writes a unique directory under `artifacts/agent-editing/`. `summary.md` holds the table described below. Use `report.json` for totals, models, replacements, click counts and the micro-USD ledger. Per-case files include tool calls, snapshots before and after, receipt visibility, undo readback and export metadata. A halted run is incomplete.
- Desktop trials record `receiptKind` as `timeline-applied` for the edit-plan chat receipt or `generation-receipt-line` for T06. T06 requires a visible `generated` line and a visible `node-b` result row in the same group. Its `receiptOperationId` must match a completed `generate` call. The new source must reach the clip, the timeline must render and undo must restore the initial revision. The kernel rehearsal labels simulated receipts `simulated`.
- Each task's `finishReasons` lists the final `finish_reason` of each metered SSE or JSON response in order, including tool continuations. A missing reason gives `null` and no responses give `[]`. Both primary model IDs require thinking. Check for `length` when tool arguments are incomplete. The output reservation and request limit stay capped at 4,096 tokens.

## Waiting time and cache

- While the app is still open (closing it deletes the isolated copy), the run copies each trial's phase times from the app's own trace into the evidence file and `report.json`: queue, waiting for the model's first token, model writing, tool execution and waiting for the confirm click, each summed over the trial, in milliseconds, numbers only. A missing number empties that phase alone and the trial still counts. The fixture run has no app, so every phase reads as missing there. A free rehearsal with the real app fails if no trial at all has timing. A single trial that was cut off or stopped to ask reads as missing.
- `summary.md` gives the median and the slowest trial per model and phase. The confirm click is made by the script, so it is not how long a creator would take.
- The cache table is per model and keeps each trial's first request apart from its later ones. An earlier trial of the same model can already have warmed the vendor's cache for a first request.
- `--cache-sample` runs T02 once on Claude Sonnet 5.5 and once on Gemini 4 Neon under the smoke caps. It does not change the model slots and cannot stand in for a smoke report.

## First-try accuracy

`--tasks gate --repeat 3` runs twelve tasks (T01, T02, T03, T03b, T04, T05, T07, T08, T09, T10, T12, T19) three times per model slot, 36 runs each. A run counts as right when every timeline edit was accepted and the final cut is right. Doing nothing never counts, and neither does a refused edit that was fixed later. The product's own repeated-failure breaker replays the calls to tell whether the app would have stopped the turn. A slot passes with at least 33 of 36 right and no stopped run. T02b, T04b, T20 and T21 are listed separately and do not change the 36.

The summary also gives, per slot, how many gate tasks were right at least once and how many were right all three times. Neither changes the verdict. A process table per model and task counts tool calls, `ask_user` questions, confirmation cards, wrong tools, tool refusals by cause (wrong arguments, the timeline changed, vendor, unexplained) and how often the composed picture was looked at with `preview_timeline` after the last edit. It is reported and never scored. Unexplained refusals are named at the top of `summary.md`. A wrong tool is a call whose edit is of a kind the task has no use for, or a `generate` or `export_video` call. It counts even when it was undone, and the first table gives the total per slot. The kinds that fit are listed per task in `summary.mjs`; tasks without a list have no number.

`--tasks` also takes a comma-separated list, `--slot 1` picks one model slot, and `--repeat` goes up to 5. Compare T02, T03, T04, T07 and T08 with the runs made before a tool change. A run that is cut off before it can be judged is recorded as `unfinished` with the reason. It is neither right nor wrong: it leaves the count of runs, the table lists it under 没跑完, and a slot with any unfinished run gets no verdict (遍数不够). In a full live run, a turn that times out or reaches its own cap is unfinished and the run goes on. The stage cap, missing usage and transport errors still stop everything. A run with any unfinished trial exits non-zero.

## Film tasks

T13 and T13b judge only the exported MP4, so any editor's cut can be scored with the same ruler. The task cards are in `film-tasks.json`.

```sh
node evals/agent-editing/media/build.mjs --film <master.mp4>
node evals/agent-editing/prove.mjs
node evals/agent-editing/prove.mjs --more
node evals/agent-editing/score.mjs T13 <cut.mp4> --exported yes
```

Media files stay out of the repository. `media/manifest.json` lists each source, its licence and checksums, and `build.mjs` cuts the pack into `artifacts/agent-editing/media/` (another place with `--out`, then pass `--media` to the other two). Give a contestant only `neutral/` for T13b.

- Exit codes: 0 passed, 3 failed, 2 cannot tell. A crash exits 1, so it never reads as a failed cut.
- No film counts as failed only when the caller says the export did not finish (`--exported no`). An unreadable or empty file also fails, after the ruler has decoded one known-good clip. A wrong path or a missing FFmpeg is the ruler's problem and gives "cannot tell".
- A dip to black between shots passes when both sides fade and full black lasts at most half a second. A hard cut to black fails, even for one frame. Using one clip with its middle removed, or at another speed, passes with a note.
- Two scores must agree before a frame is matched to a clip. Overall correlation needs 0.90: steady shots from the pack score 0.94 or more, footage from outside it 0.85 at most. Edge correlation needs 0.50: the lowest genuine score is 0.66. Mirrored pictures, a heavy vignette and wipe transitions are known to end in "cannot tell".

## Resolved candidates

| Slot | Provider | Primary modelKey | Explicit fallback |
| --- | --- | --- | --- |
| 1 | `apimart` | `deepseek-v4-pro` | `deepseek-v4.1-flash` |
| 2 | `deepseek` | `deepseek-v4-pro` | None |
| 3 | `apimart` | `claude-sonnet-5-5` | `claude-opus-5-5` |
| 4 | `apimart` | `gemini-4-neon` | None |

The model keys are written out in `fixture.mjs` and do not follow the product's default, so a change of default cannot move the baseline. Slot 4 measures the model the default is moving to, one that sees pictures and video. The run prints the model it actually sends, at the start and on every trial line. Slot 2 sends requests directly to `api.deepseek.com`. It fails before any request if [UPSTREAM_TEXT_MODEL_FACTS](../../electron/shared/modelFacts.generated.ts) lacks the exact DeepSeek provider and wire ID. Rates, live summaries and case filenames distinguish providers even when the model keys match. `--fallback deepseek-v4-pro` changes only slot 1.

## Live stages

Live runs use Electron and the vendor accounts already connected in the installed Nomi. Nobody types a key: the encrypted account is copied into an isolated profile, the app unlocks it there, and the copy is deleted afterwards. The run fails if the original changed or if a key is found in anything it wrote. Quit Nomi first and leave the vendor key variables unset.

```sh
node --test evals/agent-editing/chat.node-test.mjs
pnpm build
NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-editing-eval.paid.mjs
NOMI_SPEND_OK=1 node tests/ux/agent-editing-eval.paid.mjs --rates <file>
```

Before a paid run, `real-key` walks the same script with the saved account and an empty allow list, so nothing can leave the machine. Quit Nomi, leave `NOMI_SPEND_OK` and the vendor key variables unset, then:

```sh
NOMI_PAID_REHEARSAL=real-key node tests/ux/agent-editing-eval.paid.mjs
```

It should exit 0 and print `[rehearsal] 通过` once for each of the three smoke tasks. `report.json` under `artifacts/agent-editing/rehearsal-smoke-*/` has `complete: true`, `source: rehearsal`, and each trial's `reads` includes a model list. The amounts in it use made-up prices.

The third command is the free rehearsal: the same script, windows and ledger with a stand-in vendor, for the smoke stage only. Its report says `rehearsal` and never counts as smoke evidence. The app reaches only a relay on this machine. The relay cannot be started on its own: it takes the vendor address from the upstream the paid entry hands out, an https vendor in a real run and a stand-in on this machine in a rehearsal. The relay passes on only free read-only requests: the two balance queries (`GET /v1/user/balance`, `GET /v1/balance`, sent by the app's account balance and by the key check when an account is connected) and the app's model-list check at startup (`GET /models`, `GET /v1/models`). Any other read is not forwarded: the run stops before the next charge, `report.json` and `summary.md` say why and name every read the app asked for, and the exit code is non-zero. The no-key rehearsal starts the app once more after connecting its fake account, so it sends the same model-list check as a paid run. The relay forwards account reads, and during the measured turn it prices each chat request before sending it on. Any other paid request stops the run. Media generation has no account here, so check T06 with `--dry-run --ui`.

`--rates` takes a JSON object with `date` (current UTC YYYY-MM-DD) and one `provider/modelKey` entry per selected model, for example `{"date":"2026-01-31","apimart/deepseek-v4-pro":{"input":1,"output":2,"cacheRead":0.1}}`. Values are USD per million tokens, checked that day and covering the highest applicable tiers including cache writes. `cacheRead` is optional: the price of input served from the vendor's cache. Keep the file outside the repository. The ledger settles input the vendor reports as cache hits at `cacheRead`. It charges full price when there is no `cacheRead`, no hit count, or a hit count that cannot be right (negative, not a whole number, larger than the input; the summary says how many). The reservation before each request is always full price. The summary also gives the cache hit rate. Spend is computed from the rates file; it is not checked against what the account was actually charged.

1. `--stage smoke` uses the APIMart default in request mode for T02, T07 and N01. Inspect and report per-task spend first.
2. `--stage full --smoke-report <report.json>` requires the completed live smoke on the same commit and a successful T02. It runs four provider/model pairs × two modes × twenty tasks unless `--tasks`, `--slot` or `--approval-mode` narrows it. For rate limits or missing tool support, use `--fallback <primary-modelKey>` for an APIMart slot with a listed replacement.

The single-task and stage flags only lower limits. Each text request reserves against the remaining $0.38 per task and $0.50 smoke or $10 full. Missing usage or a reservation overrun stops the run. Limits apply per invocation. Account for any earlier charges before restarting with a reduced stage cap.
