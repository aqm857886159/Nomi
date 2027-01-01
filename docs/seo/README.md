# SEO Observatory

`pnpm seo:audit` checks the public marketing pages without reading Nomi projects, media, prompts, or user credentials. An optional `PAGESPEED_API_KEY` is used only for the Google PageSpeed request and is never written to reports. Each run records:

- page title, description, canonical, robots, Open Graph, Twitter card, language, image alt and JSON-LD;
- sitemap coverage and whether its `lastmod` is behind the checked-in page manifest;
- optional mobile PageSpeed data when `PAGESPEED_API_KEY` is configured.

Run it against the live site with `pnpm seo:audit -- --base-url https://nomiaqm.com` from an ordinary network. The site's bot protection rejects requests from cloud runner addresses, so a run there reports pages as broken when they are not. A missing PageSpeed key remains `not_configured`.

## Optimization loop

For a local investigation, run `pnpm seo:audit` to save JSON in `docs/seo/data/` and Markdown in `docs/seo/reports/`. When comparing available snapshots:

1. separate observed facts from hypotheses;
2. compare recommendations with current official search/structured-data guidance;
3. choose at most three falsifiable next experiments;
4. open a task branch and PR only for deterministic, low-risk fixes (metadata, canonical links, generated sitemap, dead-link removal);
5. leave claims, major copy, repository settings, and external integrations as reviewable recommendations.

No workflow step uploads Nomi projects, prompts, assets, or user credentials. `llms.txt`, keyword stuffing, hidden text, fake reviews, and unsupported schema are intentionally out of scope.
