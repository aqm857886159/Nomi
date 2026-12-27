#!/usr/bin/env node
// ============================================================================
// 安全门岗：防「明文 API key / 微信聊天记录 / db_key / 私有渠道配置」进 git（会 push 到公开 GitHub）。
//
// 为什么：反馈雷达持续产生微信群消息(raw.json/digest)、取钥产生 db_key(welive.yaml)，
//   都是高敏感隐私。gitignore 只是被动兜底——`git add -f` 能绕过，且**内容级泄露**（把群消息或
//   db_key 粘进某个 .md/.ts）它根本挡不住。本扫描器是主动门岗(shift-left)，接在三处：
//     ① git pre-commit 钩子（scripts/git-hooks.json → scripts/git-hook.mjs）→ 扫 staged，挡提交那一刻
//     ② git pre-push 钩子 → 扫这次要推出去的新提交（内容和说明）。推上去就公开了，所以草稿也一样扫，没有例外。
//     ③ gates:contracts 的 check:secrets → 扫全仓 tracked；CI 的 Contracts 每个 PR 都跑，合并前兜底
//   另有 Claude PreToolUse hook（secret-guard.sh）拦 `commit --no-verify` / `add -f` 这两条绕过 ① 的路。
//   对标 gitleaks/git-secrets 的 defense-in-depth，但轻量自包含、只认 Nomi 的敏感物、零依赖。
//
// 用法：
//   node scripts/check-no-secrets.mjs            扫 git staged（pre-commit 用）
//   node scripts/check-no-secrets.mjs --all      扫全部 tracked（gates / baseline 审计）
//   node scripts/check-no-secrets.mjs <file...>  扫指定文件
// 命中 → 打印详情 + exit 1（拦住）。干净 → exit 0。
// ============================================================================
import { execFileSync } from "node:child_process";
import { gitPaths } from "./lib/gitPaths.mjs";
import fs from "node:fs";

// ── 路径黑名单：这些文件本身绝不该进 git ──
const FORBIDDEN_PATHS = [
  { re: /docs\/feedback\/.*-raw\.json$/, why: "微信/评论原始抓取数据" },
  { re: /docs\/feedback\/.*-digest\.md$/, why: "分诊日报（含用户原话/昵称）" },
  { re: /docs\/feedback\/sources\.json$/, why: "私有渠道配置（群名等）" },
  { re: /docs\/feedback\/state\.json$/, why: "去重状态" },
  { re: /(^|\/)welive\.ya?ml$/, why: "WeLive 配置（含 db_key）" },
  { re: /\.db$/, why: "数据库文件（可能是微信库）" },
  { re: /(^|\/)(all_)?keys?\.json$/, why: "取钥输出（含明文 db_key）" },
  { re: /wechat[-_]?export/i, why: "微信导出目录" },
  // 执行线临时产物（2026-10-27）：Codex 线没有 Claude 会话那层 add -f 拦截 hook，这里是所有执行体都要过的一道。
  { re: /(^|\/)\.tmp-pr-body\.md$/, why: "PR 正文草稿（留在工作树里给协调读，不进提交）" },
  { re: /(^|\/)CODEX-REPORT\.md$/, why: "执行线临时报告（报告写进协调目录，不进仓库）" },
  { re: /(^|\/)\.[^/]+-walk\//, why: "走查临时产物目录（文本证据放 docs/evidence/，截图留在 CI 产物或验收机）" },
];

// ── 白名单：放行（代码/文档/模板，含正则模式或占位示例，非真数据）──
const ALLOWLIST = [
  /docs\/feedback\/sources\.example\.json$/,
  /docs\/feedback\/README/i,
  /scripts\/check-no-secrets\.mjs$/, // 本扫描器（含正则定义）
  /scripts\/lib\/feedback\/dump_wechat_key\.py$/, // 取钥脚本（含正则模式，非真 hex）
  /scripts\/welive-setup-mac\.sh$/, // setup 脚本（含路径模式）
  /docs\/plan\/.*(feedback|radar).*\.md$/i, // 方案文档（讲取钥，含占位示例）
  /docs\/.*(security|安全).*\.md$/i, // 本安全系统文档
  /\.gitignore$/,
];

// ── 内容正则：防内容级泄露（路径没命中，但正文里粘了敏感物）──
// 注意：这些正则匹配的是「真实 hex/标识」，代码里的 `[0-9a-fA-F]{96}` 这类元字符不会命中。
const SECRET_PATTERNS = [
  { name: "微信 db_key（内存格式 x'...'）", re: /x'[0-9a-fA-F]{96}'/ },
  { name: "db_key 字段赋值", re: /\b(db_?key|dbkey|session_key)\b\s*[:=]\s*['"]?[0-9a-fA-F]{60,}/i },
  { name: "wxid 个人标识", re: /\bwxid_[a-z0-9]{8,}\b/ },
  { name: "微信群 id", re: /\b\d{6,}@chatroom\b/ },
  { name: "微信数据目录路径", re: /xwechat_files[/\\][^/\\]+[/\\]db_storage/ },
];

// ============================================================================
// 凭证检测：明文 API key / token。**绕过路径白名单**（见 scan()）。
//
// 为什么单独一组、且不受 ALLOWLIST 管：
//   2026-08-25 复盘——一个真实可用的 kie.ai key 从 2026-05-28 起明文躺在
//   docs/onboarding-trials/fixtures/SECURITY-AUDIT.md:5（本仓库是 PUBLIC 的），门岗两处漏：
//     ① SECRET_PATTERNS 里根本没有 API key 模式（只认微信物）；
//     ② 就算加了也没用——ALLOWLIST 的 /docs\/.*(security|安全).*\.md$/i 恰好把那份文件整份放行，
//        而 scan() 里 `if (isAllowed(f)) continue` 是**整体跳过**，路径白名单顺带赦免了内容扫描。
//   白名单本意只是「这份文档本来就要讲微信取钥、含占位示例」，不该连凭证一起赦免。
//   所以：路径黑名单 + SECRET_PATTERNS 仍受白名单管，凭证规则对**所有文件**生效。
//   真要豁免只能用行级标记（INLINE_ALLOW），标记是逐行的、写在现场的、可 grep 审计的。
// ============================================================================

/**
 * Shannon 熵（bit/字符）。用来把「随机凭证」和「结构化数据」分开：
 * 真随机 hex 上限 4.0（实测本仓库真凭证/UUID 都在 3.4-3.9），
 * 而 magic bytes / padding 这类结构化 hex 显著更低（实测 MP4 头 = 2.476，一半字符是 0）。
 */
function shannonEntropy(s) {
  const freq = new Map();
  for (const c of s) freq.set(c, (freq.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/**
 * 供应商前缀凭证：形状本身就唯一，命中即报，不需要熵或上下文佐证。
 * 覆盖 Nomi 实际会碰到的几家 + 通用云厂商。
 */
const VENDOR_KEY_RULES = [
  { name: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{24,}/g },
  { name: "OpenAI 兼容 API key（sk-）", re: /\bsk-(?!ant-)[A-Za-z0-9]{24,}\b/g },
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/g },
  { name: "GitHub 细粒度 PAT", re: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { name: "AWS Access Key ID", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: "Slack token", re: /\bxox[abporsu]-[A-Za-z0-9-]{20,}/g },
  { name: "Replicate API token", re: /\br8_[A-Za-z0-9]{37,}\b/g },
  { name: "HuggingFace token", re: /\bhf_[A-Za-z0-9]{34,}\b/g },
];
/** 前缀对但整串低熵 = 文档占位示例（`sk-aaaaaaaa…`），不是真 key。真凭证实测远高于此。 */
const VENDOR_MIN_ENTROPY = 2.5;

/**
 * 裸 32 位 hex —— kie.ai / 火山 / 多数国内厂商 API key 的形状（也是那次真泄露的形状）。
 *
 * 这条最难做，因为泄露那行**一个上下文词都没有**（`Target: kie.ai (\`<hex>\`)`），
 * 所以不能靠「附近有 key/token/secret」来收窄——只能靠形状 + 熵。两道结构判据（实测全仓验证）：
 *
 *   ① 不「粘连」：前后紧邻 [A-Za-z0-9_\-./] 说明它是更大标识符的一段，不是独立凭证。
 *      滤掉：ComfyUI 哈希文件名 `<hex>_<hex>.png`、sketchfab 模型 ID（URL 尾部）、无横线 UUID（URL 段）。
 *   ② 熵 ≥ 3.0：滤掉 magic bytes 这类结构化 hex（MP4 头 H=2.476）。真凭证实测 H≥3.44。
 *      3.0 落在实测的 2.476 ↔ 3.441 大空档正中，两边都留足余量。
 *
 * 只认**恰好 32 位**：40 位 = git SHA-1、64 位 = SHA-256，在任何 git 仓库里都海量合法出现
 * （本仓库实测 60+ 处：commit ref、产物校验和、skills-lock）。那两个长度改由 KEYWORD_ASSIGNMENT
 * 兜（要求附近有 key/token 字样），是刻意的精度/召回取舍。
 */
/**
 * 公开资源标识字段 —— 形状像凭证，结构上不可能是凭证。
 *
 * Cloudflare 的 wrangler 配置里，绑定块的 `id`（KV 命名空间、D1 数据库、Durable Object…）
 * 是**账号下资源的公开标识**，恰好也是 32 位 hex。它不是凭证有两层结构理由：
 *   ① Cloudflare 自己规定 secret 不许写进 wrangler 配置（走 `wrangler secret put` / `.dev.vars`），
 *      所以这个文件按设计就不承载凭证；官方示例的 wrangler 配置就带着真 id 公开在文档与模板仓库里。
 *   ② 光有 id 动不了任何东西——要操作那个资源仍需账号 API token，而 token 不在这里。
 *
 * 判据是**文件 + 字段名**两条同时成立，不是放宽 32-hex 规则本身：
 * 同一份 wrangler 配置里任何**别的**位置出现 32 位 hex 照样报（比如有人把 token 写成 `"vars"`），
 * 别的文件里的 `id:` 也照样报。这样既认得公开资源标识，又不退化成「赦免整份文件」——
 * 后者正是当初漏掉 kie.ai 真泄露的病根。
 */
const PUBLIC_RESOURCE_ID = {
  file: /(?:^|\/)wrangler\.(?:jsonc?|toml)$/,
  // 绑定块里 Cloudflare 定义为公开资源标识的字段名；`id` 之外的都写全，避免误伤自造字段。
  // JSON 配置里字段名带引号（`"id":`），TOML 里不带（`id =`）——两种都要认。
  field: /\b(?:id|database_id|namespace_id|account_id|zone_id|dataset|index_name)\b["']?\s*[:=]/,
};

const BARE_HEX32 = /(?<![0-9a-zA-Z])(?:[0-9a-f]{32}|[0-9A-F]{32})(?![0-9a-fA-F])/g;
const HEX32_MIN_ENTROPY = 3.0;
const GLUE_CHAR = /[A-Za-z0-9_\-./]/;

/**
 * 关键词赋值：`api_key = "<长随机串>"` 这类。给 32 位以外的形状（40/64 位 hex、base64 token）兜底——
 * 那些长度裸扫会被 git hash 淹没，所以这里要求有明确的「这是凭证」的上下文词才报。
 */
const KEYWORD_ASSIGNMENT =
  /\b(api[_-]?key|apikey|access[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|api[_-]?token|client[_-]?secret|password|passwd)\b\s*[:=]\s*["'`]([A-Za-z0-9+/=_-]{24,})["'`]/gi;
const KEYWORD_MIN_ENTROPY = 3.0;
/**
 * 「一条不断的随机串」判据 —— 把真凭证和「描述性测试假值」分开。
 *
 * 实测本仓库测试里到处是 `apiKey: "main-process-secret-must-not-leak"` 这种 kebab 英文散文，
 * 长度和字符熵都够（≥24 位、H>3），光靠长度/熵分不开。但结构上完全不同：
 *   凭证 = 一整条不带分隔符的长随机串（hex/base64 都是）；
 *   散文 = 一串被 - _ 切开的短单词（最长那段也就 "walkthrough" 11 位）。
 * 所以按分隔符切开后取最长一段，要求 ≥20 位且熵够——散文全灭，真凭证全留。
 */
const MIN_RANDOM_RUN = 20;
const longestRun = (value) => {
  let best = "";
  for (const m of value.matchAll(/[A-Za-z0-9+/=]+/g)) if (m[0].length > best.length) best = m[0];
  return best;
};
/** 明显是占位符的赋值不算泄露（文档/示例里到处都是）。 */
const PLACEHOLDER = /^(?:x+|y+|z+|a+|0+|1+|\*+|\.+|-+|_+)$|your|example|placeholder|dummy|sample|redacted|changeme|replace|xxx|todo|fake|test[-_]?key|<.+>/i;

/**
 * 行级豁免标记。**必须带理由**（标记后面要有非空白内容），否则不生效。
 *
 * 为什么用行级标记而不是往 ALLOWLIST 加路径：路径白名单赦免整份文件——那正是这次漏掉真泄露的病根。
 * 行级标记只赦免那一行，同文件其余部分照扫；写在现场，review 时看得见；可 grep 审计（见下面棘轮）。
 */
const INLINE_ALLOW = /nomi-secret-scan:allow\s+\S/;

/**
 * 豁免标记棘轮：只减不增。想加第 N+1 个必须顺手把这个数字改大，
 * 一行 diff、review 看得见——防止「随手标一下就绿了」把门岗降级成橡皮图章。
 * 当前 5 个：scripts/lib/feedback/bilibili.test.mjs 的 B站 WBI 公开测试向量（社区文档已知答案，非凭证）；
 * electron/feedback/feedbackReport.test.ts 的脱敏金测试靶子（合成的 sk- 串，存在的意义就是被断言「不许出现在产物里」）；
 * scripts/lib/intake-radar/cloudflare.node-test.mjs 的 FAKE_ACCOUNT_ID（占位 32 位十六进制串，
 * 只用来测「从 wrangler whoami 输出里挑账号 id」的解析逻辑，只在定义处写一次字面量，
 * 其余测试都引用这个常量，不会再长出第二处）。
 */
const MAX_INLINE_ALLOWS = 5;

/** 扫一行里的凭证。返回 [{name, sample}]。`scanPath` 用于公开资源标识这条字段级判据。 */
function findCredentials(line, scanPath = "") {
  const out = [];
  for (const { name, re } of VENDOR_KEY_RULES) {
    for (const m of line.matchAll(re)) {
      // 文档里的占位示例（`sk-xxxxxxxx…`、`AKIAIOSFODNN7EXAMPLE`）形状也对，但不是真 key。
      if (PLACEHOLDER.test(m[0])) continue;
      if (shannonEntropy(m[0]) < VENDOR_MIN_ENTROPY) continue;
      out.push({ name, sample: m[0] });
    }
  }
  for (const m of line.matchAll(BARE_HEX32)) {
    const start = m.index;
    const end = start + m[0].length;
    const glued = GLUE_CHAR.test(line[start - 1] ?? "") || GLUE_CHAR.test(line[end] ?? "");
    if (glued) continue; // URL 段 / 文件名 / 复合 ID 的一部分
    if (shannonEntropy(m[0]) < HEX32_MIN_ENTROPY) continue; // magic bytes 之类结构化数据
    // 公开资源标识（wrangler 配置里的绑定 id）：文件与字段名两条同时成立才放行。
    if (PUBLIC_RESOURCE_ID.file.test(scanPath) && PUBLIC_RESOURCE_ID.field.test(line.slice(0, start))) continue;
    out.push({ name: "疑似明文 API key（32 位 hex）", sample: m[0] });
  }
  for (const m of line.matchAll(KEYWORD_ASSIGNMENT)) {
    const value = m[2];
    if (PLACEHOLDER.test(value)) continue;
    const run = longestRun(value);
    if (run.length < MIN_RANDOM_RUN) continue; // 被分隔符切碎 = 描述性假值，不是凭证
    if (shannonEntropy(run) < KEYWORD_MIN_ENTROPY) continue;
    out.push({ name: `疑似明文凭证赋值（${m[1]}）`, sample: value });
  }
  return out;
}

/** 凭证只脱敏成「头4…尾4」，避免门岗自己把 key 完整打进 CI 日志。 */
const maskSample = (s) => (s.length <= 12 ? `${s.slice(0, 2)}…` : `${s.slice(0, 4)}…${s.slice(-4)}（${s.length} 位）`);

const normalizeScanPath = (f) => String(f).replaceAll("\\", "/");
const isAllowed = (f) => ALLOWLIST.some((re) => re.test(normalizeScanPath(f)));

/**
 * 列不出文件不等于没有文件。2026-10-31 全仓清单越过缓冲上限，这里把错吞成 []，
 * 门岗写着「扫 0 个，通过」放行了整个仓库。所以失败直接红，--all 扫到 0 个也红。
 */
function listOrFail(args, label) {
  try {
    // `-z`（gitPaths 自带）：默认 quotePath 把非 ASCII 路径转义成 `"docs/\\344..."`，按该串读文件必然失败，
    // 而 readContent 的读失败会被吞掉 —— 敏感数据扫描会**静默跳过**中文名的文件。
    return gitPaths(args);
  } catch (error) {
    console.error(`  🔴 安全门岗没有扫描：${label}列不出来（${error.message}）。这不算通过。`);
    process.exit(1);
  }
}
function listStaged() {
  return listOrFail(["diff", "--cached", "--name-only", "--diff-filter=AM"], "暂存文件");
}
function listAllTracked() {
  const files = listOrFail(["ls-files"], "全部 tracked 文件");
  if (files.length === 0) {
    console.error("  🔴 安全门岗没有扫描：--all 一个文件都没列到。这不算通过。");
    process.exit(1);
  }
  return files;
}
/** 读内容：staged 模式读 index 里的版本（git show :path），否则读工作区。跳过二进制。 */
function readContent(f, staged) {
  let raw;
  if (staged) {
    // execFileSync 而非拼 shell 串：路径里的引号/空格/中文都不该由 shell 再解析一次。
    try { raw = execFileSync("git", ["show", `:${f}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); }
    catch { raw = ""; }
  } else {
    try { raw = fs.readFileSync(f, "utf8"); } catch { raw = ""; }
  }
  return raw.includes("\u0000") ? "" : raw; // 含 NUL = 二进制，跳过内容扫描（路径黑名单仍生效）
}

/**
 * 一次读完 index 里这批文件的内容：一个 `git cat-file --batch` 进程。
 * 以前每个文件起一个 `git show :path` 子进程，Windows 上 1000+ 文件的合并提交要 3 分钟以上，撞上 pre-commit 120 秒上限，
 * 合并提交根本提交不了（2026-10-10 #1128 合 main 实遇）。读到的内容与 `git show :path` 逐字节一致。
 */
function readStagedBatch(files) {
  const out = new Map();
  if (files.length === 0) return out;
  let buffer;
  try {
    buffer = execFileSync("git", ["cat-file", "--batch"], { input: files.map((f) => `:${f}`).join("\n") + "\n", maxBuffer: 1024 * 1024 * 1024 });
  } catch {
    return out;
  }
  let pos = 0;
  for (const f of files) {
    const eol = buffer.indexOf(10, pos);
    if (eol < 0) break;
    const header = buffer.toString("utf8", pos, eol);
    pos = eol + 1;
    if (header.endsWith(" missing")) continue;
    const size = Number(header.split(" ")[2]);
    if (!Number.isFinite(size)) break;
    const raw = buffer.toString("utf8", pos, pos + size);
    pos += size + 1;
    out.set(f, raw);
  }
  return out;
}

/** 一份文件的路径和这些行（整份内容，或一次改动里新增的行）里有没有不该进仓库的。 */
function forbiddenContent(f, lines) {
  const hits = [];
  let inlineAllows = 0;
  // 白名单**只**赦免路径黑名单 + 微信类内容规则；凭证规则往下对所有文件生效。
  // （整体 continue 正是当初漏掉 kie.ai key 的原因，见文件顶部凭证检测那段注释。）
  const allowed = isAllowed(f);
  const scanPath = normalizeScanPath(f);
  if (!allowed) {
    for (const { re, why } of FORBIDDEN_PATHS) {
      if (re.test(scanPath)) hits.push({ f, kind: "禁止路径", detail: why });
    }
    const content = lines.map(({ text }) => text).join("\n");
    for (const { name, re } of SECRET_PATTERNS) {
      const m = content.match(re);
      if (m) hits.push({ f, kind: "内容命中", detail: `${name}（如 "${m[0].slice(0, 20)}…"）` });
    }
  }
  const perLine = lines.map(({ text }) => findCredentials(text, scanPath));
  lines.forEach(({ no, text }, i) => {
    const found = perLine[i];
    if (!found.length) return;
    // 行级豁免：标记写在本行；若上一行是「只有标记、自己不含凭证」的注释行，也算标这一行。
    // 关键：带凭证的行上的标记**不会**顺延到下一行——否则标一行就悄悄赦免了两行，
    // 又变成范围失控的赦免（本文件的病根就是范围过大的赦免）。
    const marked =
      INLINE_ALLOW.test(text) ||
      (lines[i - 1]?.no === no - 1 && INLINE_ALLOW.test(lines[i - 1].text) && perLine[i - 1].length === 0);
    if (marked) {
      inlineAllows += found.length;
      return;
    }
    for (const { name, sample } of found) {
      hits.push({ f: `${f}:${no}`, kind: "明文凭证", detail: `${name}（${maskSample(sample)}）` });
    }
  });
  return { hits, inlineAllows };
}

function scan(files, staged) {
  const stagedContents = staged ? readStagedBatch(files) : null;
  const hits = [];
  let inlineAllows = 0;
  for (const f of files) {
    const content = stagedContents ? (stagedContents.get(f)?.includes("\u0000") ? "" : stagedContents.get(f) ?? "") : readContent(f, staged);
    const found = forbiddenContent(f, content.split("\n").map((text, i) => ({ no: i + 1, text })));
    hits.push(...found.hits);
    inlineAllows += found.inlineAllows;
  }
  // 棘轮：豁免标记只减不增（只在全仓模式下判——staged/指定文件模式看不到全量）
  if (scanningAll && inlineAllows > MAX_INLINE_ALLOWS) {
    hits.push({
      f: "scripts/check-no-secrets.mjs",
      kind: "豁免超标",
      detail: `行级豁免标记 ${inlineAllows} 个 > 基线 ${MAX_INLINE_ALLOWS} 个。豁免只减不增：先确认新标记真不是凭证，再把 MAX_INLINE_ALLOWS 改成 ${inlineAllows}`,
    });
  }
  return hits;
}

// ============================================================================
// 私有待办编号（2026-10-01）：形如 `T-<两位前缀>-<数字>` 的编号是**私有待办正本**里的条目，
// 公开仓库里出现它们 = 把私有待办的存在与结构泄露出来（编号本身不是凭证，但它指向一份不公开的账）。
// 老文件里约 130 处历史编号不追溯——**只查新增的行**，所以改一个含历史编号的老文件、没新增编号，不红。
//   · pre-commit（staged）：只看 `git diff --cached` 里新增的行；
//   · CI / `--all`：只看 merge-base(origin/main, HEAD)..HEAD 里新增的行（同一条规则，同一份判据）；
//   · 显式给文件：整份文件算新增（测试与手动抽查用）。
//   · 推送前（git-hook.mjs 调起）：同一条判据过一遍这次新推的提交说明（已在远端的提交改不了，不追溯）。
// 没有行级豁免标记：要写问题就写问题本身（「上下文超窗」「写入回执卡死」），不写编号。
// ============================================================================
export const PRIVATE_TODO_ID = /\bT-(?:RL|AG|QA|CV|DS|MO|ED|MD|EC|WB|CR)-\d+\b/g;
const PRIVATE_TODO_ID_ADVICE = "私有待办编号不进公开仓库，改成写问题本身";

/** 解析 `git diff -U0` 的输出 → Map<文件, [{no, text}]>（只含新增行；二进制文件没有 hunk，自然为空）。 */
export function parseAddedLines(diffText) {
  const added = new Map();
  let file = null;
  let lineNo = 0;
  for (const raw of String(diffText).split("\n")) {
    if (raw.startsWith("+++ ")) {
      const target = raw.slice(4).trim();
      file = target === "/dev/null" ? null : target.replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) { lineNo = Number(hunk[1]); continue; }
    if (file && raw.startsWith("+") && !raw.startsWith("+++")) {
      if (!added.has(file)) added.set(file, []);
      added.get(file).push({ no: lineNo, text: raw.slice(1) });
      lineNo += 1;
    }
  }
  return added;
}

function scanPrivateTodoIds(addedByFile) {
  const hits = [];
  for (const [file, lines] of addedByFile) {
    // 不走路径白名单：本扫描器自己、安全文档也不许写真实编号（规则的正则里没有数字，不会自己命中自己；测试里的编号运行时拼）。
    for (const { no, text } of lines) {
      for (const m of text.matchAll(PRIVATE_TODO_ID)) {
        hits.push({ f: `${file}:${no}`, kind: "私有待办编号", detail: `${m[0]} —— ${PRIVATE_TODO_ID_ADVICE}` });
      }
    }
  }
  return hits;
}

/** 合并进行中：另一个父提交（MERGE_HEAD）；不是合并 = null。 */
function mergeHeadSha() {
  try { return execFileSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; }
}

/** 去掉「另一个父提交的同一文件里本来就有」的行：剩下的才是这次合并里手写的。 */
export function dropLinesInOtherParent(addedByFile, readOtherParent) {
  const kept = new Map();
  for (const [file, lines] of addedByFile) {
    const inherited = new Set(String(readOtherParent(file) ?? "").split("\n"));
    const own = lines.filter(({ text }) => !inherited.has(text));
    if (own.length) kept.set(file, own);
  }
  return kept;
}

function readFromCommit(sha, file) {
  try { return execFileSync("git", ["-c", "core.quotePath=false", "show", `${sha}:${file}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; }
}

function gitDiffAdded(args) {
  try {
    return parseAddedLines(execFileSync("git", ["-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-ext-diff", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  } catch {
    return null;
  }
}

/** CI / --all 的「PR 差异」：显式 base 优先，否则 merge-base(origin/main, HEAD)；拿不到 = null（说明白，不假装通过）。 */
function prDiffBase() {
  const explicit = (process.env.SECRET_SCAN_BASE_REF || process.env.ROOT_CAUSE_BASE_REF || "").trim();
  if (explicit && !/^0+$/.test(explicit)) {
    try { execFileSync("git", ["rev-parse", "--verify", `${explicit}^{commit}`], { stdio: "ignore" }); return explicit; } catch { /* 往下找 */ }
  }
  try { return execFileSync("git", ["merge-base", "HEAD", "origin/main"], { encoding: "utf8" }).trim(); } catch { return null; }
}

function privateTodoHits(mode, files) {
  if (mode === "staged") {
    const added = gitDiffAdded(["--cached", "--diff-filter=AM"]) ?? new Map();
    const other = mergeHeadSha();
    // 只有新增行里真有「私有待办编号」的文件才需要去读另一个父提交（一个 git show 子进程）：1000+ 文件的合并提交原来逐个读，
    // 在 Windows 上 3 分钟、撞 pre-commit 120 秒上限（2026-10-10）。没命中的行本来就不会产生结果，先筛掉不改判据。
    const hot = new Map();
    for (const [file, lines] of added) {
      const matching = lines.filter(({ text }) => new RegExp(PRIVATE_TODO_ID.source).test(text));
      if (matching.length) hot.set(file, matching);
    }
    return scanPrivateTodoIds(other ? dropLinesInOtherParent(hot, (file) => readFromCommit(other, file)) : hot);
  }
  if (mode === "all") {
    const base = prDiffBase();
    if (!base) { console.error("  ⚠️ 私有待办编号：拿不到可信 base，本次不判 PR 差异（不拿算不出来当通过）"); return []; }
    return scanPrivateTodoIds(gitDiffAdded([base, "HEAD", "--diff-filter=AM"]) ?? new Map());
  }
  // 显式文件：整份算新增
  const whole = new Map();
  for (const f of files) {
    const text = readContent(f, false);
    if (text) whole.set(normalizeScanPath(f), text.split("\n").map((line, i) => ({ no: i + 1, text: line })));
  }
  return scanPrivateTodoIds(whole);
}

/** 这次要新推的提交：任何远端上都还没有的。 */
const NEW_COMMITS = ["HEAD", "--not", "--remotes"];
const gitText = (args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });

/** 新提交的说明 → 和新增行走同一条判据。 */
function newCommitMessages() {
  return new Map(gitText(["log", "-z", "--format=%h%n%B", ...NEW_COMMITS]).split("\0").filter(Boolean).map((entry) => {
    const [sha, ...body] = entry.split("\n");
    return [`提交说明 ${sha}`, body.map((text, i) => ({ no: i + 1, text }))];
  }));
}

/**
 * 新提交加进来的内容，一笔一笔看：前一笔写进去、后一笔又删掉的，推上去照样谁都读得到。
 * 合并提交只有手解冲突的那几行是新写的，取 -c 组合差异里两边都没有的行（`++` 开头）；两边带来的内容已经在远端，或在各自那一笔里查过。
 * git 出错就抛：查不成不当作没有。
 */
function newCommitContents() {
  const flags = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--diff-filter=AM", "--format=", ...NEW_COMMITS];
  const names = gitPaths(["log", "--name-only", "--no-merges", ...flags]).map((name) => name.trim()).filter(Boolean);
  const added = parseAddedLines(gitText(["log", "-p", "-U0", "--no-merges", ...flags]));
  const resolved = gitText(["log", "-p", "-c", "-U0", "--merges", ...flags]).split("\n");
  let file = null;
  for (const line of resolved) {
    if (line.startsWith("+++ ")) file = line.slice(4).trim().replace(/^b\//, "");
    else if (file && line.startsWith("++")) added.set(file, [...(added.get(file) ?? []), { no: 0, text: line.slice(2) }]);
  }
  return new Map([...new Set([...names, ...added.keys()])].map((name) => [name, added.get(name) ?? []]));
}

// ── 主流程 ──
// 标记会传给钩子底下的整棵进程树，单看它不够：还要是 git 传进来的那两个参数（远端名、地址），别的调用照原样扫文件。
const hookArgs = process.argv.slice(2);
if (process.env.NOMI_GIT_HOOK_DISPATCH === "pre-push" && hookArgs.length === 2 && !hookArgs.some((a) => a.startsWith("-"))) {
  const bad = [
    ...scanPrivateTodoIds(newCommitMessages()),
    ...[...newCommitContents()].flatMap(([file, lines]) => forbiddenContent(file, lines).hits),
  ];
  for (const h of bad) console.error(`  ✗ ${h.f}\n      [${h.kind}] ${h.detail}`);
  if (bad.length) console.error("  推送拦下：改掉这几条还没推出去的提交（git commit --amend，或 reset --soft 后重新提交；只在后面加一笔删掉它不行，历史里还读得到）。明文凭证先去厂商后台吊销。");
  process.exit(bad.length ? 1 : 0);
}
const args = process.argv.slice(2);
let files, mode, staged;
const scanningAll = args.includes("--all");
if (scanningAll) { files = listAllTracked(); mode = "全部 tracked 文件"; staged = false; }
else if (args.length && !args[0].startsWith("--")) { files = args; mode = "指定文件"; staged = false; }
else { files = listStaged(); mode = "git staged 文件"; staged = true; }

const hits = scan(files, staged);
hits.push(...privateTodoHits(staged ? "staged" : (scanningAll ? "all" : "files"), files));

if (hits.length) {
  console.error("\n  🔴 安全门岗拦截：检测到疑似敏感数据（明文凭证 / 微信记录 / db_key / 私有配置）");
  console.error("  " + "─".repeat(56));
  for (const h of hits) console.error(`     ✗ ${h.f}\n         [${h.kind}] ${h.detail}`);
  console.error("  " + "─".repeat(56));
  console.error("  这些绝不能进 git（会 push 到公开 GitHub，且 git 历史永久留存）。处理：");
  console.error("     · 明文凭证      → 先去厂商后台轮换/吊销那把 key，再改本仓库正文脱敏");
  console.error("                        （公开仓库改 git 历史没意义：已被抓取/fork/缓存，轮换才是止血）");
  console.error("                        流程见 docs/security/feedback-data-safety.md「明文凭证泄露」");
  console.error("     · 数据文件误 add → git rm --cached <file>（确认它已在 .gitignore）");
  console.error("     · 内容级泄露    → 删掉正文里的敏感串（db_key/群消息/wxid）");
  console.error("     · 凭证确属误报  → 在**那一行**加注释 `nomi-secret-scan:allow <为什么不是凭证>`");
  console.error("                        （别往 ALLOWLIST 加路径——那会赦免整份文件，正是漏掉真泄露的病根）");
  console.error("     · 非凭证类误报  → 加进 scripts/check-no-secrets.mjs 的 ALLOWLIST");
  console.error("     · 已经提交了    → 见 docs/security/feedback-data-safety.md 的应急处理\n");
  process.exit(1);
}
console.log(`  ✓ 安全门岗通过：扫 ${files.length} 个${mode}，无明文凭证/微信记录/db_key/私有配置泄露。`);
