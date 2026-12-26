# Attribution

- **Pack**: `manju-laoli-suite`
- **Upstream repository**: https://github.com/lixiaoxiao9888-create/manju-laoli-skill
- **Pinned commit SHA**: `cbc8e437bf3404b8dad4c0694977e1b954f08127`
- **License**: `MIT` ([raw license](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/cbc8e437bf3404b8dad4c0694977e1b954f08127/LICENSE))
- **Upstream author(s)**: lixiaoxiao9888-create & Short-Drama Director Suite contributors
- **Vendored scope**: Pure Markdown knowledge, templates, and reference guides only. All upstream executable code (`scripts/`, `bin/`, `hooks/`, `.py`, `.js`, `.ts`, `.sh`, `.bat`, `.command`), helper configs, and bulk media binaries are excluded.
- **Modifications**: Added Nomi v3 YAML frontmatter (`metadata.nomi.library`, `indexTier: "search-only"`), consolidated nested `SKILL.md` files to `GUIDE.md` with upstream frontmatter removed, flattened 72 nested `references/engines/<engine>/references/*` files to depth `<= 4` (`references/engines/<engine>/*`) with internal links updated, replaced credentialed HTTP snippet in `comfyui-canvas-automation.md` with a declarative payload contract table, and stripped/redacted executable CLI, script, external HTTP, and credential invocations for safe desktop-agent consumption.

- **Excluded**: All 31 Python scripts (`run_stage.py`, `run_all_checks.py`, upstream check scripts), upstream mini-workbench desktop launchers (.bat/.command), and 5 docs/QR images.
- **Consolidated**: 1 master (`short-drama-director`) + 10 sub-engines merged into 1 umbrella `SKILL.md` + `references/`.
- **Cover preview (`assets/cover.jpg`)**: Upstream showcase image (`data/images/case550.jpg`, resized cleanly to `860 px` tall / `129,956 B`) from `freestylefly/awesome-gpt-image-2` @ `1622bb6547f7044acfcc7391af548e72d1b47029` (`MIT`, Copyright (c) 2026 freestylefly).
