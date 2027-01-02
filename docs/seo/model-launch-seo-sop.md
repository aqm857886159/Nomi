# Model-Launch Content SEO Workflow (SOP)

This guide defines the repeatable end-to-end workflow for turning every newly integrated AI model in Nomi into a bilingual (`zh-CN` + `en`), search-intent-complete landing page on `nomiaqm.com` while passing every site, editorial, structured-data, and SEO gate.

---

## 1. Confirm Catalog Eligibility & Exact Slug

When a new model lands in the desktop app (`site-data.json` sync), inspect its exact catalog slug, `canonicalId`, exposed channel parameters, and editorial status before writing anything:

```bash
node scripts/site/model-intro-status.mjs
node scripts/site/scaffold-model-seo.mjs --list-missing
```

Only catalog-eligible models (`recognized: true`, `lifecycle !== "legacy"`, and at least one API-key vendor with `authType !== "none"`) publish to `/models/<slug>` and `/en/models/<slug>`. Always verify:

- **Exact `slug` & `canonicalId`** in `marketing/data/site-data.json` (`front.model` must match `canonicalId` verbatim).
- **Wired Nomi parameters** (`facts.intents`, `facts.references`, `facts.resolutions`, `facts.aspectRatios`, `facts.durationSeconds`, `facts.audio`): document only modes and slots Nomi genuinely exposes today, and explicitly note unwired upstream sub-modes under Known Limits / `notFor`.

---

## 2. Primary-Source Research & Fact Rules

Collect verified facts from primary sources before drafting:

1. **Official announcements & API docs**: release date (`released` in `YYYY-MM-DD`, `YYYY-MM`, or `YYYY` — omit if unconfirmed), native capabilities, parameter ranges, and known constraints. Do not cite third-party aggregator blogs listed in `NON_OFFICIAL_HOSTS` (`scripts/marketing/library/editorial.mjs`).
2. **Dated public benchmarks**: for public leaderboards, cite a registered `benchmark` id from `scripts/marketing/library/benchmarks.mjs` with exact `date` (`<= checkedAt`) and numeric fields (`rank`, `elo`, `ci` or `ciLow`/`ciHigh` or `anchor: true`, `votes`, or `status: unlisted`). For vendor-published reports, use `source`, `url`, `date`, `claim`, and `summary`. Never use free-text `metric`, placeholder domains (`example.com`/`org`/`net`), or invented scores.
3. **Real reproducible cases**: gather 2–3 concrete scenarios (`title`, `scenario`, `settings`, `prompt`) tailored to the model's real syntax (timeline cues, reference tags, aspect ratio, or negative constraints).
4. **Pricing Gate compliance (`scripts/check-site-pricing.mjs`)**: never place currency figures (`$`, `¥`, `元`, `美元`, `credits`) or banned per-unit billing phrases (`按秒计费`, `每张计费`, `per second billing`, `per image pricing`) in model prose, frontmatter, descriptions, or comparison matrices outside `[data-price-table]` / `<pre class="prompt-text">`. Focus copy on Nomi's BYOK (bring your own API key) workflow and channel routing.

---

## 3. Scaffold Bilingual Dossiers

Generate compliant starter drafts in `marketing/content/models/<slug>.{zh-CN,en}.md`:

```bash
node scripts/site/scaffold-model-seo.mjs <slug> [--source <official-model-url>]
```

For vendor families not built into `FAMILY_DOCS` (for example new or third-party model families), `--source <official-model-url>` is required—the scaffolder exits non-zero without writing files instead of emitting placeholder links like `example.com`, and `scripts/check-site-editorial.mjs` rejects placeholder domains (`example.com` / `example.org` / `example.net`) offline.

The scaffolder pre-populates valid YAML frontmatter from `marketing/data/site-data.json` (fitting `description` to 50–160 characters, choosing eligible peer `relatedModels`, and inserting the exact four `SECTION_HEADINGS` required by `scripts/marketing/library/editorial.mjs`).

Replace all `[TODO...]` placeholders in both `.zh-CN.md` and `.en.md`:

- `headline` & `description`: clear primary-keyword positioning (`50–160` characters, unique per locale; English title/description/H1 must contain zero Chinese characters).
- `verdict`: 1–2 sentence direct answer covering what the model does, where it excels/ranks, when to pick it, and how to run it in Nomi with your own API key.
- `bestFor` / `notFor`: honest 2–3 bullet tradeoffs for both strength fit and avoidance boundaries.
- `evaluation`: 1–2 dated public benchmarks or verified technical specs with clickable official URLs.
- `cases`: 2–3 practical examples with one-click copyable `prompt` blocks.
- `faqs`: 2–4 search-aligned Q&A pairs (rendered in `<details>` accordions and emitted automatically into `FAQPage` JSON-LD alongside `TechArticle`, `HowTo`, `SoftwareApplication`, and `BreadcrumbList`).
- `relatedModels`: 2–4 peer catalog slugs (`self` is forbidden; every entry must exist in `site-data.json`).
- **Four required body sections** (never add `#` H1 inside markdown body):
  - `zh-CN`: `## 新在哪` / `## 适合做什么` / `## 提示词要点` / `## 已知限制`
  - `en`: `## What’s new` / `## What it’s good for` / `## Prompting tips` / `## Known limits`
- Check English spacing carefully: always put a space after `.` / `!` / `?` before the next sentence so English editorial checks stay clean.

---

## 4. Wire Hub Links, Redirects & Radar Coverage

1. **Flagship comparison hub (`scripts/marketing/library/compare-page.mjs`)**: when a new model enters flagship or high-intent comparison cohorts, update the curated video/image comparison tables, scenario picks, and FAQs on `/models/compare` & `/en/models/compare`.
2. **Search-variant & retired aliases (`marketing/_redirects`)**: if searches commonly target an alternate slug (for example `/models/gemini-nano-banana-3 -> /models/nano-banana-3`) or a model retires, add `301` redirects in `marketing/_redirects` (both `/` and `/en/` paths).
3. **Live audit list (`docs/seo/config.json`)**: add high-priority flagship model routes to `publicPaths` (both locales) and ensure they remain present in `marketing/sitemap.xml`.

---

## 5. Build, Audit & Verify Locally

Run the complete build and verification loop before pushing:

```bash
pnpm run build:site
pnpm run test:site
pnpm run test:seo
node scripts/check-retired-ui-terms.mjs
node scripts/seo/seo-audit.mjs --dir marketing --out-dir /tmp/nomi-seo-check --reports-dir /tmp/nomi-seo-check
```

Note that `scripts/seo/seo-audit.mjs` enforces:
- Every page in `marketing/sitemap.xml` passes `META-*`, `SCHEMA-*`, `MEDIA-ALT`, and bidirectional `hreflang` checks.
- Every rule in `marketing/_redirects` returns the configured `301` status and resolves to a `200` target.
- Every path in `docs/seo/config.json` `publicPaths` resolves `200` (with `--dir marketing` or CI `--fallback-dir marketing` when Cloudflare blocks automated requests to the live edge).
- Automated checks (`pnpm run test:site:visual` + desktop 1440px / mobile 390px visual spot-checks on new model pages and `/models/compare`) confirm zero horizontal overflow and readable layout hierarchy.
