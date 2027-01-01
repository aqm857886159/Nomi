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

- `--dry-run` uses the production schema, edit kernel and revision function with simulated receipt and undo observations. The scripted calls in `rehearsal.mjs` are the only place that names an editing tool. Everything else asks the product's own tool table which calls edit the timeline and what they come down to. Each mode intentionally produces twenty passes, one no-op (T06) and an invalid T11 export. The runner checks this distribution by task. These counts measure the fixture.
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

## A three-turn portrait short

```sh
node --test evals/agent-editing/short-film*.node-test.mjs
node evals/agent-editing/short-film.mjs --dry-run
node evals/agent-editing/short-film.mjs --replay
node evals/agent-editing/short-film.mjs --capture /private/path/to/export
node evals/agent-editing/short-film.mjs --mac-capture /private/path/to/export
node evals/agent-editing/short-film.mjs --probe-capture /private/path/to/pairs.jsonl
```

These commands are offline. `--replay` edits three fresh timelines with the production kernel and replays temporary session JSONL, raw Gemini receipts, panel events and snapshots through the same reader as `--capture`. It uses the three original portrait shots registered under `video-canvas-follow-hand-1080p15` plus the repository's black serum still. These substitute for the product footage. Each rehearsal includes a tool continuation and a paid-shaped compaction record. Timings and costs are simulated. `--dry-run` also waits for five pairs of local replies.

Use three or more **fresh copies of the same isolated project**, each with an empty timeline and no prior conversation. Only the existing three five-second clips should be used. Start a new series whenever the metered model, protocol, initial thinking configuration, system prompt or tool declarations change.

1. Attach the product image and send “做一条 15 秒竖屏带货片”.
2. Check the 9:16 cut has three five-second shots in order, a caption covering shot two, and a title ending with shot three. Then send “第二段剪短一秒，节奏快一点，字幕跟着对上”.
3. Check that only shot two and its caption became one second shorter, with no gap. Then send “结尾那句大字再大一点，往下放一些，别贴着顶”. Inspect the last frame for product overlap.

### Offline metering rehearsals

The full Node suite automatically discovers the short-film tests. Its test output includes a synthetic short-film receipt for this checkout and separate photo and control observations. For a focused assistant change, run the same offline tests with `node --test evals/agent-editing/short-film*.node-test.mjs`. Look for the checkout revision, model, three trials and `synthetic: true`. These timings and estimates exercise the measurement code. They cannot establish a change in real latency, cache behavior or spending.

This tool meters one model, `gemini-4-neon`, named in `short-film-metrics.mjs`. It is not the default assistant and does not follow it, so a report here says nothing about the model a new install starts with. A capture of any other model is rejected. To meter another model, change that name and adapt the offline transport, then collect a new series. A pair recorded on another model is rejected even when both files name the same one.

Run one series per task. Each command starts three separate samples and prints JSON. Keep the original failures if the run stops.

```sh
node evals/agent-editing/short-film.mjs --rehearse short-film
node evals/agent-editing/short-film.mjs --rehearse mid-chat
node evals/agent-editing/short-film.mjs --rehearse phone-photo
node evals/agent-editing/short-film.mjs --rehearse photo-control
node evals/agent-editing/short-film.mjs --compare first.json --compare second.json
```

The full cut starts from an empty timeline. The mid-chat task starts at the same first cut and history for each sample. The photo task carries 4,000,000 synthetic bytes on the opening request. It asks for two further background changes in the same conversation without attaching another file. The control uses the same three messages without the image. Both exercise upload accounting. The older two-message samples cannot be used in this comparison. Compare like tasks only, using distinct revisions and matching model settings. Do not fill in missing fields or compare a failed sample.

The in-memory transport reserves a maximum before each simulated send, including continuations and compaction. The caps are USD 0.30 per sample and USD 0.90 per series. The two balance observations are one minute apart on a simulated clock. No real balance, latency or spend is measured. A quoted price, an estimate or a balance change cannot bound a live request. These commands do not authorize live trials or enforce caps for any other runner.

### Local capture contract

`--capture` reads a private export made on the host. Raw input stays on that host. The result is labelled `unverified-import` or `rehearsal`. A file alone cannot certify budget controls, attribution or a successful live run. The ordinary A0 relay buffers responses and rejects images. The network guard redacts bodies and may truncate at 65,536 string units. Leave those protections intact. A private import cannot recover missing evidence.

**Run the free local rehearsal first.** This reader provides no spending authorization. Keep live collection disabled unless the authorized host allows only assistant calls and reserves every charge before sending, including images in the prompt, retries and compaction. Stop if a reservation would exceed USD 0.30 per trial or USD 0.90 across the three trials. The existing text-only quote cannot reserve a picture request. An earlier balance check, a post-run log or a simulated ledger cannot enforce those limits.

Use UTF-8 without a BOM. Preserve the final newline of each pi transcript. Put a `manifest.json` at the export root. Supply `version` 1, `revision` (the tested 40-character commit), `image` (relative file path), `clips` (three relative source file paths in order) and `projects` (at least three relative directories). Each directory contains the following files.

- The isolated project's original `.nomi/agent-sessions/<lane>/*.jsonl` and its `assets/` tree. Keep one independent pi session per copy. Keep the session directory inside that project. Preserve assistant usage and compaction entries with any associated usage. Any recorded `nomi.ui.trace` must show completion with no stop, error or unpriced run.
- `before.json`, `turn-1.json`, `turn-2.json`, `turn-3.json` are saved project snapshots with the same top-level `id` within a trial and `payload.timeline`. Copy them when the requested revision lands. The reader checks content fingerprints from each clip's own project asset URL, with no query or fragment. It checks that framing and source ranges survive the edits except for the requested one-second trim, and verifies captions, title and shot timing.
- `events.jsonl` has one row per observation with a one-based `turn`, `type` and epoch millisecond `at`. Record one each of `send` (the composer send click), `visible-text` (first nonempty, visible `[data-v4-markdown]` in an assistant row after that user row), `idle` (composer leaves running) and `saved` (verified project snapshot). The app's first token can include thinking or tool deltas, so it cannot substitute for visible text. Include `billedUsd` on the saved event only with an attributable account debit.
- `wire.jsonl` holds every assistant and summary POST in send order. Each row has a one-based `turn`, zero-based per-turn `index`, `provider`, `model`, optional `responseModel`, `protocol` (`gemini` or `openai`), epoch millisecond `startedAt` and `endedAt`, complete serialized `requestBody`, and the final raw `usageMetadata` (Gemini) or `usage` (OpenAI). The first dialogue POST must start by `visible-text` and every dialogue POST must finish by `idle`. Background summaries may finish by `saved`. Omit credentials, headers and URLs. A truncated request, retry without a receipt or several POSTs with only one aggregate summary cannot be reconciled.

Each sample includes the protocol and a digest of the initial thinking settings. `posts` lists the turn, type, start and end in milliseconds relative to that turn's send, and cost source. Overlapping requests can share waiting time. For local pi estimates the four cost components must reconcile to the total. A pi total marked `totalFromProvider` requires a matching numeric `cost` on the raw usage receipt.

Read `medians.turns`, `medians.edits` (the two edits together) and `medians.all`. `waitingMs` sums time spent waiting. `wallMs` includes pauses, `persistedMs` extends to the operator-confirmed snapshot readback, and `firstTextMs` measures when the observer first detected visible response text. `usageUsd` includes summary costs from pi. `billedUsd` is an imported claim and stays null without a reported debit. Missing raw cache fields leave affected statistics null. Cumulative pi `computeCacheWaste` differences retain cross-turn misses and reset at compaction. `samples[].breaks` compares system instructions, tools and old messages. Request numbers start at one. Field indices and Unicode character offsets start at zero. Keep all hashes and session identifiers on the host. Share only necessary totals, field positions and offsets. Paths use public protocol fields and numeric positions for private keys.

### Mac request log

Use `--mac-capture` for the walk's original `bodies.json` array from `paid.readAllowedRequests()` instead of `wire.jsonl`. Keep the rest of the export layout. It accepts the catalogued APIMart model endpoint and complete `body.text` only. Each model POST needs `via`. Use only `fetch` or only `rehearsal-vendor` throughout a series. Stand-in traffic forces `rehearsal` even without a manifest label. Guard `at` records dispatch. The dialogue end is inferred from pi’s `message.timestamp` plus `message.durationMs`. The guard can establish prefix equality only after redaction. Without common request IDs, overlapping retries with identical charges are inconclusive. A compaction uses its own `usage` row and has no response timer. The result reports `source: "guard"` and names the missing evidence. Provider cache columns stay null. `piCacheRead`, `piCacheHitRatio` and `piWaste` use only the session's recorded usage. A missing or truncated POST, mismatched model, unknown duration or failed request invalidates the trial. Collect the same source for the entire series.

Use a fresh isolated host and project for each trial. Avoid the historical launch and dump scripts, which enable media models or overwrite previous logs. Run this in the host’s existing window context **before each send**. This observer never clicks or invokes a model.

```js
const { observeFilmTurn } = await import(process.cwd() + '/evals/agent-editing/short-film-capture.mjs')
globalThis.filmSteps ??= []
globalThis.finishFilmTurn = await observeFilmTurn(win, project.projectRoot, globalThis.filmSteps.length + 1)
```

Use the host's normal send and idle controls. After verifying that the requested edit is saved, run `globalThis.filmSteps.push(await globalThis.finishFilmTurn())` before the next turn. The observer timestamps the send click, polls every 100 ms for visible assistant prose after the new user bubble, and records the running composer returning to idle. Keep the window focused and the panel open. A text range must be visible within the scroll area and the window. Backgrounding or missing a state invalidates the trial. The reading has 100 ms sampling granularity. Check the final frame for overlap. Do not print the snapshots.

After three turns, save a new trial directory **before the host finishes**. Set `DRAMA_DIR` to a private directory outside the checkout. Add `.nomi/agent-sessions` and `assets` from the same archived project to the directory returned by `mkdtempSync`. Never commit, print or share raw evidence.

```js
const fs = await import('node:fs')
const path = await import('node:path')
const dir = fs.mkdtempSync(path.join(process.env.DRAMA_DIR, 'short-film-'))
fs.chmodSync(dir, 0o700)
const put = (name, text) => fs.writeFileSync(dir + '/' + name, text, { mode: 0o600, flag: 'wx' })
const steps = globalThis.filmSteps
if (steps.length !== 3) throw Error('Expected three completed turns')
put('bodies.json', JSON.stringify(paid.readAllowedRequests()))
put('before.json', JSON.stringify(steps[0].before))
steps.forEach((s, i) => put('turn-' + (i + 1) + '.json', JSON.stringify(s.project)))
put('events.jsonl', steps.flatMap(s => s.events).map(e => JSON.stringify(e)).join('\n') + '\n')
```

### Delay pairs

`--probe-capture` reads ten sequential JSONL rows with the same wire fields. Each row must specify the same model and protocol. If transport tags are present, they must agree across all ten rows and stand-ins remain labelled as rehearsals. A supplied response model must match. The script verifies identical serialized text requests against `probeInput(model, protocol)`, checks timestamps and reports observed end-to-start gaps alongside 0, 500, 1000, 2000 and 5000 ms. An observed gap must differ from its target by less than 250 ms, half the smallest spacing, so adjacent ranges cannot overlap. Each call is replayed through the existing A0 budget ledger. The estimate uses catalog prices. It cannot prove what was billed or enforce a past budget. Earlier pairs may warm later ones. Keep the second model's results in a separate file. Only the authorized host can run the actual paired sends.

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
