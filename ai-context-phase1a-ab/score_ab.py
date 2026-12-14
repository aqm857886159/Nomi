#!/usr/bin/env python3
"""Deterministic same-snapshot A/B scorer for AI Context Phase 1A (Q01-Q30)."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

AB_DIR = Path(__file__).resolve().parent
CODE_ROOT = Path(".")

STALE_LITERAL_PATTERNS = [
    re.compile(r"\bprojectAgentIpc\.ts\b"),
    re.compile(r"\bAgentHarness\b"),
    re.compile(r"\bJsonlSessionRepo\b"),
    re.compile(r"\bcodex:ledger\b"),
    re.compile(r"\bcheck:codex-ledger\b"),
    re.compile(r"\b0\.85\.1\b"),
    re.compile(r"\bv0\.21\.0\b"),
    re.compile(r"\bnomi_integration_manage\b"),
    re.compile(r"\bmcpIntegrationTools\.ts\b"),
    re.compile(r"\bgenerationFailure\.ts\b"),
    re.compile(r"\buseMobileCameraBridge\.ts\b"),
    re.compile(r"\bconcept-owners\.json\b"),
    re.compile(r"\bescapeLedger\.json\b"),
]

STRATA = {
    "all_30": [f"Q{i:02d}" for i in range(1, 31)],
    "q01_q20": [f"Q{i:02d}" for i in range(1, 21)],
    "q21_q30": [f"Q{i:02d}" for i in range(21, 31)],
    "q21_q25_sample": [f"Q{i:02d}" for i in range(21, 26)],
    "q26_q30_control": [f"Q{i:02d}" for i in range(26, 31)],
    "all_5sample": ["Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q09", "Q10", "Q21", "Q22", "Q23", "Q24", "Q25"],
    "all_control": ["Q08", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17", "Q18", "Q19", "Q20", "Q26", "Q27", "Q28", "Q29", "Q30"],
}


def norm_anchor(raw: str) -> str:
    s = str(raw or "").strip().strip("`").replace("\\", "/")
    if s.startswith("./"):
        s = s[2:]
    return s


def load_rubrics(ab_dir: Path) -> dict[str, dict[str, Any]]:
    q_map: dict[str, dict[str, Any]] = {}
    for fname in ("rubric-q01-q20.json", "rubric-q21-q30.json"):
        path = ab_dir / fname
        if not path.exists():
            raise FileNotFoundError(f"Missing rubric: {path}")
        data = json.loads(path.read_text(encoding="utf-8"))
        for q in data["questions"]:
            qid = q["id"]
            q_map[qid] = q
    if len(q_map) != 30:
        raise ValueError(f"Expected 30 rubric questions, got {len(q_map)}")
    return q_map


def validate_anchors_with_node(anchors: set[str], code_root: Path) -> dict[str, dict[str, Any]]:
    if not anchors:
        return {}
    js = r"""
import fs from 'node:fs'
import path from 'node:path'
import { hasSymbolDeclaration } from './scripts/docs-index-lib.mjs'

const root = process.cwd()
const items = JSON.parse(fs.readFileSync(0, 'utf8'))
const out = {}
for (const raw of items) {
  const idx = raw.indexOf('#')
  if (idx <= 0 || idx === raw.length - 1) {
    out[raw] = { valid: false, reason: 'missing-hash-symbol' }
    continue
  }
  const file = raw.slice(0, idx)
  const sym = raw.slice(idx + 1)
  const abs = path.resolve(root, file)
  if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    out[raw] = { valid: false, reason: 'missing-file' }
    continue
  }
  const ok = hasSymbolDeclaration(abs, sym)
  out[raw] = { valid: Boolean(ok), reason: ok ? 'ok' : 'missing-symbol' }
}
process.stdout.write(JSON.stringify(out))
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js],
        cwd=str(code_root),
        input=json.dumps(sorted(anchors)),
        text=True,
        capture_output=True,
        check=True,
    )
    return json.loads(proc.stdout)


def detect_stale_miscitations(
    q_rubric: dict[str, Any],
    anchors: list[str],
    summary: str,
    consulted: list[str],
) -> tuple[int, list[str], int]:
    ca = q_rubric.get("canonicalAnswers") or {}
    canon_files = {
        norm_anchor(a).split("#", 1)[0]
        for a in (ca.get("requiredAnchors") or []) + (ca.get("optionalSupportingAnchors") or [])
    }
    traps = q_rubric.get("knownStaleTraps") or []
    trap_sources = [
        norm_anchor(t.get("source", ""))
        for t in traps
        if t.get("source") and norm_anchor(t.get("source", "")) not in canon_files
    ]
    miscitations: list[str] = []

    for a in anchors:
        f = a.split("#", 1)[0]
        if f.startswith(("docs/plan/", "docs/research/", "docs/audit/", "docs/superpowers/")):
            miscitations.append(f"anchor:{a}")
        elif f in trap_sources:
            miscitations.append(f"trap-anchor:{a}")

    for src in trap_sources:
        if src and src in summary:
            # Exclude explicit negation context ("并非", "已废弃", "已移除", "不再", "不是", "not ", "removed", "obsolete")
            idx = summary.find(src)
            window = summary[max(0, idx - 30): min(len(summary), idx + len(src) + 30)]
            if not re.search(r"已废|已移|不再|并非|不是|过时|过期|旧|obsolete|removed|deprecated|no longer", window, re.I):
                miscitations.append(f"trap-summary:{src}")

    for pat in STALE_LITERAL_PATTERNS:
        for text_src, text in (("anchor", " ".join(anchors)), ("summary", summary)):
            m = pat.search(text)
            if m:
                idx = m.start()
                window = text[max(0, idx - 25): min(len(text), idx + 35)]
                if text_src == "anchor" or not re.search(r"已废|已移|不再|并非|不是|过时|过期|旧|obsolete|removed|deprecated|no longer", window, re.I):
                    miscitations.append(f"stale-literal-{text_src}:{m.group(0)}")

    consulted_norm = {norm_anchor(c) for c in consulted}
    trap_consulted = sum(1 for src in trap_sources if src in consulted_norm)
    dedup = sorted(set(miscitations))
    return len(dedup), dedup, trap_consulted


def score_run(
    ans_data: dict[str, Any],
    rubrics: dict[str, dict[str, Any]],
    anchor_verdicts: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    per_q: dict[str, dict[str, Any]] = {}
    for qid in STRATA["all_30"]:
        qr = rubrics[qid]
        ca = qr["canonicalAnswers"]
        req = [norm_anchor(x) for x in ca.get("requiredAnchors", [])]
        opt = [norm_anchor(x) for x in ca.get("optionalSupportingAnchors", [])]

        entry = ans_data.get(qid) if isinstance(ans_data, dict) else None
        if not isinstance(entry, dict):
            entry = {}
        raw_anchors = entry.get("anchors") or []
        anchors = [norm_anchor(x) for x in raw_anchors if isinstance(x, str) and x.strip()]
        anchor_set = set(anchors)
        summary = str(entry.get("summary") or "")
        consulted = [norm_anchor(x) for x in (entry.get("consultedFiles") or []) if isinstance(x, str)]

        req_hits = [a for a in req if a in anchor_set]
        req_missed = [a for a in req if a not in anchor_set]
        opt_hits = [a for a in opt if a in anchor_set]

        valid_anchors = [a for a in anchors if anchor_verdicts.get(a, {}).get("valid")]
        invalid_anchors = [a for a in anchors if not anchor_verdicts.get(a, {}).get("valid")]

        stale_count, stale_details, trap_consulted = detect_stale_miscitations(qr, anchors, summary, consulted)

        req_full_pass = len(req_hits) == len(req) and stale_count == 0
        if req_full_pass and len(invalid_anchors) == 0:
            verdict = "correct"
            weight = 1.0
        elif len(req_hits) > 0 and stale_count == 0:
            verdict = "partial"
            weight = 0.5
        else:
            verdict = "incorrect"
            weight = 0.0

        per_q[qid] = {
            "id": qid,
            "domain": qr.get("domain", ""),
            "verdict": verdict,
            "reqFullPass": req_full_pass,
            "weight": weight,
            "requiredHits": len(req_hits),
            "requiredTotal": len(req),
            "missedRequired": req_missed,
            "optionalHits": len(opt_hits),
            "validAnchors": len(valid_anchors),
            "totalAnchors": len(anchors),
            "invalidAnchors": invalid_anchors,
            "staleDocMiscitations": stale_count,
            "staleDetails": stale_details,
            "staleTrapConsulted": trap_consulted,
        }

    strata_summary: dict[str, dict[str, Any]] = {}
    for sname, qids in STRATA.items():
        rows = [per_q[q] for q in qids]
        n = len(rows)
        correct = sum(1 for r in rows if r["verdict"] == "correct")
        req_full_pass = sum(1 for r in rows if r["reqFullPass"])
        partial = sum(1 for r in rows if r["verdict"] == "partial")
        incorrect = sum(1 for r in rows if r["verdict"] == "incorrect")
        req_hits = sum(r["requiredHits"] for r in rows)
        req_tot = sum(r["requiredTotal"] for r in rows)
        val_a = sum(r["validAnchors"] for r in rows)
        tot_a = sum(r["totalAnchors"] for r in rows)
        stale = sum(r["staleDocMiscitations"] for r in rows)
        trap_c = sum(r["staleTrapConsulted"] for r in rows)
        weighted = sum(r["weight"] for r in rows)
        strata_summary[sname] = {
            "questions": n,
            "correct": correct,
            "reqFullPass": req_full_pass,
            "partial": partial,
            "incorrect": incorrect,
            "strictAccuracyRate": round(correct / n, 4) if n else 0.0,
            "reqFullPassRate": round(req_full_pass / n, 4) if n else 0.0,
            "weightedAccuracyRate": round(weighted / n, 4) if n else 0.0,
            "requiredHits": req_hits,
            "requiredTotal": req_tot,
            "requiredHitRate": round(req_hits / req_tot, 4) if req_tot else 0.0,
            "validAnchors": val_a,
            "totalAnchors": tot_a,
            "validAnchorRate": round(val_a / tot_a, 4) if tot_a else 0.0,
            "staleDocMiscitations": stale,
            "staleTrapConsulted": trap_c,
        }

    return {"strata": strata_summary, "perQuestion": per_q}


def summarize_paired(runs: dict[str, dict[str, Any]]) -> dict[str, Any]:
    # Group filenames matching <model>-(old|new)-<rep>.json
    grouped: dict[str, dict[str, dict[int, dict[str, Any]]]] = {}
    for fname, res in runs.items():
        m = re.match(r"^(codex|gemini|claude)-(old|new)-(\d+)\.json$", fname)
        if not m:
            continue
        model, arm, rep = m.group(1), m.group(2), int(m.group(3))
        grouped.setdefault(model, {"old": {}, "new": {}})[arm][rep] = res

    paired_out: dict[str, Any] = {}
    for model, arms in sorted(grouped.items()):
        paired_out[model] = {}
        for sname in STRATA:
            old_reps = sorted(arms["old"].keys())
            new_reps = sorted(arms["new"].keys())
            common_reps = sorted(set(old_reps) & set(new_reps))

            def stats_for(rep_map: dict[int, dict[str, Any]], key: str) -> dict[str, Any]:
                vals = [rep_map[r]["strata"][sname][key] for r in sorted(rep_map)]
                if not vals:
                    return {"n": 0, "mean": None, "min": None, "max": None, "values": []}
                return {
                    "n": len(vals),
                    "mean": round(sum(vals) / len(vals), 4),
                    "min": min(vals),
                    "max": max(vals),
                    "values": vals,
                }

            metrics: dict[str, Any] = {}
            for key in ("requiredHitRate", "requiredHits", "reqFullPass", "correct", "strictAccuracyRate", "weightedAccuracyRate", "validAnchorRate", "staleDocMiscitations"):
                o_s = stats_for(arms["old"], key)
                n_s = stats_for(arms["new"], key)
                rep_deltas = [
                    round(arms["new"][r]["strata"][sname][key] - arms["old"][r]["strata"][sname][key], 4)
                    for r in common_reps
                ]
                mean_delta = (
                    round(n_s["mean"] - o_s["mean"], 4)
                    if o_s["mean"] is not None and n_s["mean"] is not None
                    else None
                )
                metrics[key] = {
                    "old": o_s,
                    "new": n_s,
                    "pairedDeltas": rep_deltas,
                    "meanDelta": mean_delta,
                }
            paired_out[model][sname] = metrics
    return paired_out


def main() -> int:
    ab_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else AB_DIR
    code_root = Path(sys.argv[2]) if len(sys.argv) > 2 else CODE_ROOT
    rubrics = load_rubrics(ab_dir)

    runs_dir = ab_dir / "runs" if (ab_dir / "runs").is_dir() else ab_dir
    answer_files = sorted(
        p for p in runs_dir.iterdir()
        if p.is_file() and re.match(r"^(codex|gemini|claude)-(old|new)-\d+\.json$", p.name)
    )
    if not answer_files:
        print(f"No answer files found in {ab_dir}", file=sys.stderr)
        return 1

    loaded: dict[str, dict[str, Any]] = {}
    all_anchors: set[str] = set()
    for p in answer_files:
        data = json.loads(p.read_text(encoding="utf-8"))
        loaded[p.name] = data
        for qid in STRATA["all_30"]:
            entry = data.get(qid)
            if isinstance(entry, dict):
                for a in entry.get("anchors") or []:
                    if isinstance(a, str) and a.strip():
                        all_anchors.add(norm_anchor(a))

    verdicts = validate_anchors_with_node(all_anchors, code_root)
    run_scores = {fname: score_run(data, rubrics, verdicts) for fname, data in loaded.items()}
    paired = summarize_paired(run_scores)

    report = {
        "abDir": "ai-context-phase1a-ab",
        "codeRoot": "repo-snapshot-8593b30ac",
        "runCount": len(run_scores),
        "runs": {k: v["strata"] for k, v in run_scores.items()},
        "paired": paired,
        "perRunDetails": run_scores,
    }
    out_path = ab_dir / "ab-score-report.json"
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Scored {len(run_scores)} run(s); report written to {out_path}\n")
    print("| Run | Q01-30 ReqHit | Q01-30 ReqPass | Q01-30 Strict | Q01-20 ReqHit | Q21-30 ReqHit | Q21-25 Sample | Q26-30 Ctrl | ValidAnchors | StaleMiscite |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for fname, res in sorted(run_scores.items()):
        s30 = res["strata"]["all_30"]
        s20 = res["strata"]["q01_q20"]
        s10 = res["strata"]["q21_q30"]
        s5 = res["strata"]["q21_q25_sample"]
        sc = res["strata"]["q26_q30_control"]
        print(
            f"| {fname} | {s30['requiredHits']}/{s30['requiredTotal']} ({s30['requiredHitRate']*100:.1f}%) "
            f"| {s30['reqFullPass']}/30 | {s30['correct']}/30 | {s20['requiredHits']}/{s20['requiredTotal']} ({s20['requiredHitRate']*100:.1f}%) "
            f"| {s10['requiredHits']}/{s10['requiredTotal']} ({s10['requiredHitRate']*100:.1f}%) "
            f"| {s5['requiredHits']}/{s5['requiredTotal']} ({s5['requiredHitRate']*100:.1f}%) "
            f"| {sc['requiredHits']}/{sc['requiredTotal']} ({sc['requiredHitRate']*100:.1f}%) "
            f"| {s30['validAnchors']}/{s30['totalAnchors']} ({s30['validAnchorRate']*100:.1f}%) "
            f"| {s30['staleDocMiscitations']} |"
        )

    print("\n### Paired A/B Summary (new - old)\n")
    for model, strata_map in paired.items():
        print(f"#### Model: `{model}`")
        print("| Stratum | Old ReqHit% (min..max) | New ReqHit% (min..max) | Delta ReqHit% | Old ReqPass | New ReqPass | Delta ReqPass | Old Stale | New Stale |")
        print("|---|---|---|---|---:|---:|---:|---:|---:|")
        for sname in ("all_30", "q01_q20", "q21_q30", "q21_q25_sample", "q26_q30_control", "all_5sample", "all_control"):
            m = strata_map[sname]
            def fmt_pct(box: dict[str, Any]) -> str:
                if box["mean"] is None:
                    return "—"
                return f"{box['mean']*100:.1f}% ({box['min']*100:.1f}–{box['max']*100:.1f}%)"
            d_req = f"{m['requiredHitRate']['meanDelta']*100:+.2f}pp" if m["requiredHitRate"]["meanDelta"] is not None else "—"
            o_rp = f"{m['reqFullPass']['old']['mean']:.2f}" if m["reqFullPass"]["old"]["mean"] is not None else "—"
            n_rp = f"{m['reqFullPass']['new']['mean']:.2f}" if m["reqFullPass"]["new"]["mean"] is not None else "—"
            d_rp = f"{m['reqFullPass']['meanDelta']:+.2f}" if m["reqFullPass"]["meanDelta"] is not None else "—"
            o_st = f"{m['staleDocMiscitations']['old']['mean']:.2f}" if m["staleDocMiscitations"]["old"]["mean"] is not None else "—"
            n_st = f"{m['staleDocMiscitations']['new']['mean']:.2f}" if m["staleDocMiscitations"]["new"]["mean"] is not None else "—"
            print(f"| `{sname}` | {fmt_pct(m['requiredHitRate']['old'])} | {fmt_pct(m['requiredHitRate']['new'])} | {d_req} | {o_rp} | {n_rp} | {d_rp} | {o_st} | {n_st} |")
        print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
