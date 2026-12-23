# Attribution

- **Pack**: `manju-laoli-suite`
- **Upstream repository**: https://github.com/lixiaoxiao9888-create/manju-laoli-skill
- **Pinned commit SHA**: `cbc8e437bf3404b8dad4c0694977e1b954f08127`
- **License**: `MIT` ([raw license](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/cbc8e437bf3404b8dad4c0694977e1b954f08127/LICENSE))
- **Upstream author(s)**: lixiaoxiao9888-create & Short-Drama Director Suite contributors
- **Vendored scope**: Pure Markdown knowledge, templates, and reference guides only. All upstream executable code (`scripts/`, `bin/`, `hooks/`, `.py`, `.js`, `.ts`, `.sh`, `.bat`, `.command`), helper configs, and bulk media binaries are excluded.
- **Modifications**: Added Nomi v3 YAML frontmatter (`metadata.nomi.library`, `indexTier: "search-only"`), consolidated nested `SKILL.md` files to `GUIDE.md` with upstream frontmatter removed, and stripped/redacted executable CLI/script/npx/curl/API-key invocations for safe desktop-agent consumption.

- **Excluded**: All 31 Python scripts (`run_stage.py`, `run_all_checks.py`, upstream check scripts), upstream mini-workbench desktop launchers (.bat/.command), and 5 docs/QR images.
- **Consolidated**: 1 master (`short-drama-director`) + 10 sub-engines merged into 1 umbrella `SKILL.md` + `references/`.
