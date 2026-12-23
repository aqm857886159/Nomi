# Attribution

- **Pack**: `open-film-skills`
- **Upstream repository**: https://github.com/62656456/ai-film-skills
- **Pinned commit SHA**: `5fda5740853969c3dcb690b5b386dd1acc4c5f02`
- **License**: `Apache-2.0` ([raw license](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/LICENSE))
- **Upstream author(s)**: 62656456 & Open Film Skills contributors
- **Vendored scope**: Pure Markdown knowledge, templates, and reference guides only. All upstream executable code (`scripts/`, `bin/`, `hooks/`, `.py`, `.js`, `.ts`, `.sh`, `.bat`, `.command`), helper configs, and bulk media binaries are excluded.
- **Modifications**: Added Nomi v3 YAML frontmatter (`metadata.nomi.library`, `indexTier: "search-only"`), consolidated nested `SKILL.md` files to `GUIDE.md` with upstream frontmatter removed, flattened 141 nested `references/<group>/<pkg>/references/*` files to depth `<= 4` (`references/<group>/<pkg>/*`) with internal links (including `THIRD_PARTY_NOTICES.md`) updated, and stripped/redacted executable CLI, script, external HTTP, and credential invocations for safe desktop-agent consumption.

- **Apache-2.0 Notice**: Original `LICENSE` and `THIRD_PARTY_NOTICES.md` are preserved (with one relative reference path updated for the flattened layout).
- **Excluded**: All 47 Python/JS scripts, `agents/openai.yaml`, 162 images, 10 videos, GIFs, ZIPs, `.blend` files, fonts, and `docs/research/`.
- **Companion Knowledge Base (linked only, NOT vendored)**: `62656456/ai-film-knowledge-base` @ `7fccce827b38e58bc96603076e558449cd9c1534` (`CC-BY-4.0`, 105 authored director notes + 696 original teaching illustrations — https://github.com/62656456/ai-film-knowledge-base).
- **Cover preview (`assets/cover.jpg`)**: Upstream showcase image (`data/images/case395.jpg`, resized cleanly to `1024 px` wide / `110,567 B`) from `freestylefly/awesome-gpt-image-2` @ `1622bb6547f7044acfcc7391af548e72d1b47029` (`MIT`, Copyright (c) 2026 freestylefly).
