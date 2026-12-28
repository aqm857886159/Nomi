# Model integration acceptance evidence

This directory stores redacted, reviewable acceptance inputs and results for the
conversational model-integration boundary. It must never contain API keys,
credential references, signed URLs, user file paths, or raw provider error pages.

The two process journeys (J0 discovery without the repository, J4 no-spend
restart readback) no longer have window scripts of their own. The same facts are
held by tests that run on every PR:

- `electron/integrationCertification/integrationSession.test.ts`: an unsigned generic host cannot
  write; the session is persisted.
- `electron/integrationCertification/integrationSessionTerminal.test.ts`: an unfinished session is
  still there after a restart.
- `tests/ux/packaged-mcp-smoke.e2e.mjs`: tools and resources can be read from
  the packaged app.

`manifest.template.json` is the schema-shaped checklist. The dated JSON file is
the latest local evidence snapshot; `unverified` entries are intentional when a
real provider, native ComfyUI instance, WorkBuddy host, or release restart
account is not available. Mock traffic never upgrades an external entry to
`pass`.
