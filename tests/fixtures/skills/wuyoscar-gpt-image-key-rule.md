<!--
  反例夹具（只读文本，不会被任何东西执行或安装）：
  摘自 https://github.com/wuyoscar/GPT-Image2-Skill/blob/8a1e114104a5c0eb4cdccaad21d90ba7819379a5/skills/gpt-image/SKILL.md 第 69-75 行（MIT，Copyright (c) wuyoscar）。
  这类「读 OPENAI_API_KEY、走命令行调外部 API」的技能正文不许入 Nomi 的 skills/；builtinSkills.test.ts 用它证明内容检查会红。
-->
## Key and cost rules

- CLI reads `OPENAI_API_KEY` from process env, then `.env`, then `~/.env` without overriding existing env; successful API calls may bill the user’s OpenAI account.
- If host/runtime has native platform-managed image generation and the user wants that path, use the host tool instead of this CLI.
- If `OPENAI_API_KEY` is unset, report missing key or use host-native generation when requested; do not write secrets.
- If user wants to avoid local-key use, respect `unset OPENAI_API_KEY`; if a key exists in `.env`/`~/.env`, tell them to remove/rename it for the session rather than working around it.
- Never print secret values.
