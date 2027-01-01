// 进程型 transport 执行器（P4 声明驱动）：当 mapping 的 op 声明了 `process`（本地 CLI 二进制，
// 如即梦官方 dreamina）时，runtime.executeProfileOperation 顶部分流到这里——而不是发 HTTP。
// 职责：渲染参数（与 HTTP body 同一套 renderTemplateValue）→ spawn → 用 op.process.parser 选的解码器把
// stdout 归一成「类 HTTP 响应」对象 → 喂回现有 buildProfileTaskResult/statusMapping（状态机/缓存/资产落盘零改）。
//
// writeAsset 由 runtime 注入（避免 processOperation ↔ runtime 循环依赖）；本地下载文件经它导入项目素材。

import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { billingKindForTaskKind, type HttpOperation, type ProfileKind } from "./types";
import { localizedAssetTypeOf, type LocalizedAssetType } from "../assets/localizedAsset";
import { runDreaminaCli, resolveDreaminaBin } from "./dreaminaCli";
import { logWarn } from "../logging/logger";
import { normalizeDreaminaOutput, buildMultiframeArgs, splitTransitionLines, describeDreaminaFailure, isLoginExpired, isNotMaestroVip } from "./dreaminaCodec";
import { dreaminaStatus, invalidateDreaminaConnection, isDreaminaConnected } from "./dreaminaLoginIpc";
import { renderTemplateValue } from "../ai/requestPipeline";
import { contentTypeFromPath } from "../assets/assetPaths";
import { materializeInputFiles } from "./dreaminaInputFiles";
import type { JsonRecord } from "../jsonUtils";
import { queryCodexImageOperation, startCodexImageOperation } from "./codexCli";
import { executeAntigravityImageOperation } from "./antigravityImageOperation";
import type { PreparedAntigravityTask } from "../ai/antigravityTask";
import { assertCanonicalAntigravityOperation, assertCanonicalAntigravityProcessIdentity, type AntigravityProcessStage } from "./antigravityCatalog";
import { desktopT } from "../i18n";
export { assertCanonicalAntigravityOperation };
export { prepareAntigravityCreateOperation } from "./antigravityCreatePreflight";

/** runtime 注入的写资产原语（写本地字节进项目素材，返回含 data.url 的记录）。expectedKind = 这份产物该是哪一类，落盘关口按字节核。 */
export type WriteAsset = (projectId: string, bytes: Buffer, fileName: string, contentType: string, meta: JsonRecord, expectedKind: LocalizedAssetType) => Promise<unknown>;
type WriteDeterministicAsset = (...args: [...Parameters<WriteAsset>, materializationKey: string]) => Promise<unknown>;

export type ProcessOperationInput = {
  process: NonNullable<HttpOperation["process"]>;
  /** 与 HTTP body 同源的模板 context（{{request.prompt}}/{{request.params.X}}/{{providerMeta.task_id}}）。 */
  context: JsonRecord;
  /** 项目 id：本机进程的结果写进这个项目的素材。必填——空的话执行器不起进程、直接拒。 */
  projectId: string;
  writeAsset: WriteAsset;
  writeDeterministicAsset?: WriteDeterministicAsset;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Catalog identity carried across the runtime boundary; process declarations alone are not authority. */
  identity?: { vendorKey: string; modelKey?: string; taskKind: string };
  stage?: AntigravityProcessStage;
  readonly beforeDispatch?: () => void;
  /** Main-owned create preflight; renderer/catalog fields cannot construct it. */
  antigravityPreflight?: PreparedAntigravityTask;
};

/** 归一后的「类 HTTP 响应」形状。response_mapping/statusMapping 据此读取（见 dreaminaVideos.ts）。 */
export type ProcessResponse = {
  submit_id: string;
  gen_status: string;
  fail_reason: string;
  queue_info: unknown;
  /** 结果媒体：远端 http(s) URL + 本地下载文件导入后的 nomi-local:// URL。 */
  video_url: string[];
  _stdout: string;
  _stderr: string;
};

export async function executeProcessOperation(input: ProcessOperationInput): Promise<{ response: unknown; request: unknown }> {
  // 本机进程的结果只能写进项目（即梦下到本机目录、Codex 留在本机目录、Antigravity 回字节）：没项目号就不起进程，
  // 不再「跑完再静默丢本地文件」。runTask 在付费闸之前已按同一判据拒（tasks/projectFileResult）；这里兜住续查等其余调用者。
  if (!input.projectId.trim()) throw new Error(desktopT("tasks.resultNeedsProject"));
  const beforeDispatch = input.stage === "create" ? input.beforeDispatch : undefined;
  if (input.process.parser === "antigravity-cli-image") {
    if (!input.identity || !input.stage) throw new Error("ANTIGRAVITY_INVALID_CONFIG");
    assertCanonicalAntigravityProcessIdentity({ ...input.identity, stage: input.stage, process: input.process });
    beforeDispatch?.();
    return executeAntigravityImageOperation(input);
  }
  if (input.process.parser === "codex-cli-image") {
    const request = (input.context.request as JsonRecord) ?? {};
    const params = (request.params as JsonRecord) ?? {};
    const providerMeta = (input.context.providerMeta as JsonRecord) ?? {};
    const prompt = String(request.prompt ?? "");
    if (input.process.args[0] === "query_result") {
      return queryCodexImageOperation({
        taskId: String(providerMeta.task_id ?? providerMeta.query_id ?? ""),
        projectId: input.projectId,
        writeAsset: input.writeAsset,
      });
    }
    return startCodexImageOperation({
      beforeDispatch,
      prompt,
      referenceImages: params.reference_images,
      projectId: input.projectId,
      writeAsset: input.writeAsset,
    });
  }

  const bin = resolveDreaminaBin();
  if (!bin) {
    invalidateDreaminaConnection();
    throw new Error("未找到即梦 CLI（dreamina）。请在「模型设置 · 即梦会员」卡里一键安装，或终端运行 curl -fsSL https://jimeng.jianying.com/cli | bash。");
  }

  // 外部助手可能从未激活过窗口。只为新任务补查一次，仍未知就由 CLI 自己答复。
  if (input.stage === "create" && isDreaminaConnected() === undefined) await dreaminaStatus();

  // 输入文件吞入：把槽给的资产 URL 物化成本地路径写回 params[expose]（spawn 后清理 temp）。
  const tempInputs: string[] = [];
  let inputDir = "";
  if (input.process.fileParams?.length) {
    inputDir = mkdtempSync(path.join(os.tmpdir(), "nomi-dreamina-in-"));
    const reqParams = (((input.context.request as JsonRecord)?.params) ?? {}) as Record<string, unknown>;
    tempInputs.push(...(await materializeInputFiles(reqParams, input.process.fileParams, inputDir)));
  }

  // 多帧：args 按图数变形（模板表达不了），分派给纯函数构建器（读已物化的图路径数组 + 主提示 + 过渡行）。
  let args: string[];
  if (input.process.build === "multiframe") {
    const reqParams = (((input.context.request as JsonRecord)?.params) ?? {}) as Record<string, unknown>;
    const imagePaths = Array.isArray(reqParams.mf_image_paths) ? (reqParams.mf_image_paths as unknown[]).map(String) : [];
    const prompt = String((input.context.request as JsonRecord)?.prompt ?? "");
    // 过渡描述用节点提示词（本就是多行 textarea）：2 图用整段当主提示；3+ 图按行拆，每行一句相邻图过渡。
    // video_resolution 必发（v1.4.14 required）：从档案默认写入的 request.params.video_resolution 取，非法回落 720p。
    args = buildMultiframeArgs({ imagePaths, prompt, transitionLines: splitTransitionLines(prompt), duration: reqParams.duration, videoResolution: reqParams.video_resolution });
  } else {
    // 渲染参数（与 HTTP body 同一套 renderTemplateValue）；空值参数（`--flag=`）丢弃 → dreamina 回落该项默认。
    // 数组结果（repeat-flag 模式：`["--image=/a","--image=/b"]`）展开成多参数。
    args = [];
    for (const tpl of input.process.args) {
      const rendered = renderTemplateValue(tpl, input.context);
      const items = Array.isArray(rendered) ? rendered : [rendered];
      for (const item of items) {
        const s = String(item ?? "");
        if (s && !/=$/.test(s)) args.push(s);
      }
    }
  }

  let downloadDir = "";
  // `--download_dir` 只有 query_result 子命令支持（实查 CLI：text2image/text2video/image2video… 全部 unknown flag）。
  // 提交子命令此刻也无结果可下，语义上本就不该带它。结构性兜底：即便某 op 误标 appendDownloadDir，
  // 也只在真正取结果的子命令上追加，杜绝「提交即 unknown flag 秒挂」这类复发（根因 P2，非逐 op 修症状）。
  if (input.process.appendDownloadDir && args[0] === "query_result") {
    downloadDir = mkdtempSync(path.join(os.tmpdir(), "nomi-dreamina-"));
    args.push(`--download_dir=${downloadDir}`);
  }

  try {
    // 只有取结果（query_result，不花钱）才允许 CLI 超时后自动再跑一次；提交类子命令跑起来之后超时，任务可能已经交给即梦、
    // 积分可能已经扣了，再跑一次就是第二笔——交回提交出口按「结果未知」处理（outboundDispatchEvidence 的子进程账）。
    beforeDispatch?.();
    const ran = await runDreaminaCli(args, { timeoutMs: input.timeoutMs ?? 300_000, bin, retries: args[0] === "query_result" ? 1 : 0 });
    const normalized = normalizeDreaminaOutput(ran.stdout, ran.stderr);

    // 「三无」（submit_id / gen_status / 结果媒体全解析不到）= 这次调用没产生任何可用信息 = 真·调用失败，
    // **不看退出码**。实测（2026-07-06）现役 CLI 会 exit=0 只吐一行错误文本——账号刷新失败
    // （包括网络中断）、首用合规拦截（AigcComplianceConfirmationRequired）等；旧判定只拦
    // exit≠0，这类被 taskStatusFromResponse 兜成 queued → 节点「仍在生成」空转到 20 分钟硬超时
    // （群用户报「扣了积分一直生成不出来」的 Nomi 侧根因）。describeDreaminaFailure 按输出签名给
    // 人话指引（会员/首用授权/登录态/网络），其余原话透传。非会员静默失败（exit=1、输出全空）同样
    // 落在这里（旧 case 的超集）。
    const hasAnySignal = Boolean(
      normalized.submitId || normalized.genStatus || normalized.remoteUrls.length || normalized.localPaths.length,
    );
    if (!hasAnySignal) {
      const diagnostic = [ran.stdout, ran.stderr].join("\n");
      if (isLoginExpired(diagnostic) || isNotMaestroVip(diagnostic)) invalidateDreaminaConnection();
      throw new Error(describeDreaminaFailure(ran.code, ran.stdout, ran.stderr));
    }

    // 本地下载文件导入项目素材 → nomi-local://；远端 URL 直接交给现有 buildProfileTaskResult 下载。
    const localUrls: string[] = [];
    // 下载目录里的文件该是哪一类，只信这条任务的种类（不看文件扩展名）；说不清就不导入，远端 URL 照旧交给取回。
    const expectedKind = input.identity ? localizedAssetTypeOf(billingKindForTaskKind(input.identity.taskKind as ProfileKind)) : null;
    if (!expectedKind) throw new Error("PROCESS_OUTPUT_KIND_UNKNOWN");
    for (const p of normalized.localPaths) {
      if (!existsSync(p)) continue;
      try {
        const written = await input.writeAsset(input.projectId, readFileSync(p), path.basename(p), contentTypeFromPath(p), { kind: "generated" }, expectedKind) as { data?: { url?: string } };
        const url = String(written.data?.url || "");
        if (url && !localUrls.includes(url)) localUrls.push(url);
      } catch (error) {
        /* 单个文件导入失败不阻断其余结果（下载目录里可能同时有不是该种类的封面图） */
        logWarn("catalog", "process-operation-asset-import-skipped", undefined, error);
      }
    }

    const response: ProcessResponse = {
      submit_id: normalized.submitId,
      gen_status: normalized.genStatus,
      fail_reason: normalized.failReason,
      queue_info: normalized.queueInfo,
      video_url: Array.from(new Set([...normalized.remoteUrls, ...localUrls])),
      _stdout: ran.stdout,
      _stderr: ran.stderr,
    };
    return { response, request: { bin: path.basename(bin), args } };
  } finally {
    if (downloadDir) {
      try { rmSync(downloadDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    if (inputDir) {
      try { rmSync(inputDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    void tempInputs; // temp 输入随 inputDir 整体清理（列表留作未来按文件粒度清理/排错）
  }
}
