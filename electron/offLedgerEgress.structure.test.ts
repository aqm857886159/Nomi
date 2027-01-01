/**
 * 结构测试：主进程里**不经 appFetch 的出网口**，每一个都必须登记在下面这张表里（V-1047 B1，2026-10-06）。
 *
 * 为什么：付费提交「确定没离开本机」的判据（`outboundDispatchEvidence.observeSubmissionHandoffs`）读的是派发账——
 * HTTP 由 appFetch 记，子进程由 `child_process` 诊断通道记。账上看不见的出网口一旦出现在付费派发里，账就是 0 笔，
 * 一次已经交给供应商的提交会被说成「没发出」，用户重试 = 第二笔扣费。所以每个这样的口子只有两种合法处置：
 *   · `ledger`：派发账看得见它（目前只有异步子进程：spawn / exec / execFile / fork 都经 `child_process` 诊断通道）；
 *   · `outside-paid-dispatch`：它不在任何付费派发的调用链上，写清为什么。
 * 新加一个出网口没登记 → 红；登记了但扫不到了也红。这张表管扣钱和外发，扫描器认不出某种新写法时，
 * 「登记了却扫不到」是唯一会响的地方，所以不跟其他名单「少了只提示」走。
 *
 * 普通 Node HTTP 只许走 appFetch（`check:network-entry` 管），派发账看得见；但看得见不等于先问过、先记过账。
 * 所以每个伸手去拿发请求函数的文件都登记在 `HTTP_SENDERS`：会下付费单的写明在哪道准入后面，其余写明为什么不花钱。
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

type Primitive = "child-process" | "child-process-sync" | "websocket" | "chromium-net" | "inherited-stdin" | "raw-socket" | "isolated-runtime" | "ai-sdk";
type Entry = { disposition: "ledger" | "outside-paid-dispatch"; reason: string };

const CHILD_ASYNC: Entry = { disposition: "ledger", reason: "异步子进程：每个 ChildProcess 都经 child_process 诊断通道进派发账" };

/** key = `相对路径#出网口`。 */
const REGISTRY: Record<string, Entry> = {
  "electron/export/jianying/jianyingDraft.ts#child-process": { ...CHILD_ASYNC, reason: "capcut-cli 写剪映草稿：本机文件进、本机文件出，只从导出 IPC 起，不在付费派发里" },
  "electron/catalog/dreaminaCli.ts#child-process": { ...CHILD_ASYNC, reason: "即梦 CLI：runTask process 分支的付费出网口，靠 child_process 诊断通道记账（矩阵 CLI 各格）" },
  "electron/ai/antigravityProcess.ts#child-process": { ...CHILD_ASYNC, reason: "Antigravity CLI 执行：runTask process 分支的付费出网口，靠 child_process 诊断通道记账" },
  "electron/ai/antigravityConnection.ts#child-process": { ...CHILD_ASYNC, reason: "Antigravity 预检（版本 / 模型清单）；在付费派发里起的话也进账（只会更保守）" },
  "electron/catalog/dreaminaLoginIpc.ts#child-process": { ...CHILD_ASYNC, reason: "即梦登录 / 余额：设置页 IPC，不在付费派发里；即使被调进派发也进账" },
  "electron/catalog/codexCli.ts#child-process": CHILD_ASYNC,
  "electron/agentLane/laneCodingSandbox.mts#child-process": CHILD_ASYNC,
  "electron/agentHost/acpHost.ts#child-process": { ...CHILD_ASYNC, reason: "外部 ACP Agent 子进程：异步 spawn 经 child_process 诊断通道进派发账，花钱仍由 Nomi 付费卡把关" },
  "electron/agentHost/localAgentDiscovery.ts#child-process": { ...CHILD_ASYNC, reason: "选中后可选的 --version 探测：异步 execFile 经 child_process 诊断通道进派发账，不在付费派发里" },
  "electron/capabilityCore/mcpHttpForwarder.ts#inherited-stdin": { disposition: "outside-paid-dispatch", reason: "Windows Electron 只读宿主继承的标准输入 fd 0，接收 MCP 请求；供应商派发和记账在活实例执行，不经此管道" },
  "electron/capabilityCore/mcpInstanceBoot.ts#child-process": CHILD_ASYNC,
  "electron/capabilityCore/mcpInstanceBoot.ts#raw-socket": { disposition: "outside-paid-dispatch", reason: "仅连本机 127.0.0.1 探测 MCP 回环端口是否已监听就绪，不出本机、不在任何付费派发调用链上" },
  "electron/attentionSoundPlayer.ts#child-process": CHILD_ASYNC,
  "electron/assets/assetImportProgress.ts#child-process": { disposition: "outside-paid-dispatch", reason: "macOS 同卷 APFS 素材导入调系统自带 /bin/df、/bin/cp -cP 与 /usr/bin/chflags，只操作本机文件、不联网，不在付费派发里" },
  "electron/video/trimVideo.ts#child-process": { ...CHILD_ASYNC, reason: "视频节点直接剪辑：本机 ffmpeg 只读写本地文件、不联网，不在付费派发里" },
  "electron/export/mediaProbe.ts#child-process": CHILD_ASYNC,
  "electron/localSpeech/localSpeechInstall.ts#child-process": CHILD_ASYNC,
  "electron/localSpeech/localSpeechServer.ts#child-process": CHILD_ASYNC,
  "electron/localSpeech/localSpeechSound.ts#child-process": CHILD_ASYNC,
  "electron/video/depthVideoJob.ts#child-process": CHILD_ASYNC,
  "electron/video/detectShotCuts.ts#child-process": CHILD_ASYNC,
  "electron/video/extractAudioTrack.ts#child-process": CHILD_ASYNC,
  "electron/video/extractVideoFrame.ts#child-process": CHILD_ASYNC,
  "electron/video/framesToVideo.ts#child-process": CHILD_ASYNC,
  "electron/providerAdapter/tests/serviceReservationRaceFixture.ts#child-process": CHILD_ASYNC,
  "electron/productionRun/productionRunE2eFixture.ts#child-process": CHILD_ASYNC,
  "electron/productionRun/productionRunE2eFixture.ts#child-process-sync": { disposition: "outside-paid-dispatch", reason: "测试夹具里同步跑 ffmpeg 造片源，不进生产包的付费路径" },
  "electron/ai/fixtures/antigravity.mjs#child-process": { disposition: "outside-paid-dispatch", reason: "测试用的 Antigravity CLI 替身脚本（它自己就是被 spawn 的那个进程），不进生产付费路径" },
  "electron/ai/fixtures/antigravity.mjs#child-process-sync": { disposition: "outside-paid-dispatch", reason: "同上：替身脚本内部同步探环境，不是 Nomi 主进程的出网口" },
  "electron/comfyuiProgressSocket.ts#websocket": { disposition: "outside-paid-dispatch", reason: "本机 ComfyUI 的进度推送（只听不交）；本机 ComfyUI 不进制作 Run（登记的例外），提交走 HTTP" },
  "electron/director/mobileBridgeServer.ts#websocket": { disposition: "outside-paid-dispatch", reason: "手机遥控的本机 WebSocket 服务端，只收不发付费请求" },
  "electron/browser/media/browserViewMedia.ts#chromium-net": { disposition: "outside-paid-dispatch", reason: "内置浏览器里下载网页媒体（用户在浏览器里点的），不是生成提交" },
  "electron/diagnostics/diagnosticsFacts.ts#isolated-runtime": { disposition: "outside-paid-dispatch", reason: "导出诊断包时在 worker 线程里数工程节点数：只读本机工程文件、回传一个数字，不联网、不碰供应商，也不在任何付费派发的调用链上（用户点「导出诊断」才跑）" },
  "electron/video/shotBoundaryThread.ts#isolated-runtime": { disposition: "outside-paid-dispatch", reason: "本机帧轨计算只收灰度小图和相邻帧特征，回传切点帧号与分数。无线程内联网、供应商调用或账单操作。" },
  "electron/assets/phonePhoto.ts#isolated-runtime": { disposition: "outside-paid-dispatch", reason: "手机照片导入时在 worker 线程里解码：只收本机那张照片的字节、回传像素，不联网、不碰供应商（用户自己放照片才跑）" },
};

/** 能把请求发出去的函数：统一出口，和它上面几个会替人下付费单、自己不要准入的执行器。 */
const HTTP_SENDER_NAMES = new Set([
  "appFetch", "hardenedFetch", "hardenedFetchText", "fetchVendorWithBaseFallback", "requestJson", "requestBinary", "requestMultipart", "requestMediaFile",
  "modelCallTransport", "observeModelFetch", "sendProfileJson", "sendNoMappingImageFallback", "executeProfileOperation", "executeMultipartOperation",
  "runMultipartProfileOperation", "executeSynchronousAudioOperation", "runAudioTask", "runCustomCallScript",
]);

/** `behind` = 付费单先过哪个文件里的准入；`free` = 这里的请求为什么不花钱。 */
type HttpSender = { behind: string; note?: string } | { free: string };
const RUN_TASK: HttpSender = { behind: "electron/runtime.ts" };
const COMFYUI: HttpSender = { free: "只问创作者自己那台 ComfyUI，不经供应商" };
const RESULT_DOWNLOAD: HttpSender = { free: "只取已经出好的结果或公开素材" };
const PUBLIC_PAGE: HttpSender = { free: "只读公开网页或文档，不带密钥" };
const ACCOUNT_READ: HttpSender = { free: "只读账户、模型清单或已有任务，供应商不收费" };
const LOCAL_SERVICE: HttpSender = { free: "只连本机服务" };

const HTTP_SENDERS: Record<string, HttpSender> = {
  "electron/runtime.ts": { behind: "electron/runtime.ts", note: "runTask 先过 admission.spendGate 才碰出口" },
  "electron/audioTaskRunner.ts": RUN_TASK,
  "electron/audio/synchronousAudioResponse.ts": RUN_TASK,
  "electron/catalog/profileHttpRequest.ts": RUN_TASK,
  "electron/catalog/multipartOperation.ts": RUN_TASK,
  "electron/catalog/customCallDispatch.ts": RUN_TASK,
  "electron/catalog/customCallRunner.ts": { behind: "electron/catalog/customCallTrialOrders.ts", note: "ScriptAdmission 必填：正式出图整段由 runTask 准入，试跑每一单各记一单" },
  "electron/catalog/customCallIpc.ts": { behind: "electron/catalog/customCallTrialOrders.ts" },
  "electron/textTaskRunner.ts": { behind: "electron/textTaskRunner.ts" },
  "electron/providerAdapter/compiler.ts": { behind: "electron/providerAdapter/compilerOrders.ts" },
  "electron/connectors/tikhubConnector.ts": { behind: "electron/connectors/tikhubConnector.ts" },
  "electron/capabilityCore/apimartGenerationProvider.ts": { behind: "electron/capabilityCore/generationRuntimeAdapter.ts", note: "只有 Run 批过的那一份才走到 provider.submit" },

  "electron/tasks/taskResultQuery.ts": ACCOUNT_READ,
  "electron/tasks/acceptedTaskResult.ts": { free: "重放已收下的脚本单：kind 固定 recovery，写请求只还原上次的回答，不再发" },
  "electron/ai/onboarding/modelListProbe.ts": ACCOUNT_READ,
  "electron/ai/onboarding/vendorAccountBalance.ts": ACCOUNT_READ,
  "electron/vendor/cost.ts": ACCOUNT_READ,
  "electron/catalog/directKeyCredential.ts": { free: "验密钥：只发 credentialProbePolicy 证明过零费用的探测" },
  "electron/connectors/tikhubRoute.ts": { free: "只探两条线路通不通，打的是不计费的健康端点" },
  "electron/localRuntime/localTextCapabilityProbe.ts": { free: "真叫一次模型，但 IPC 只放行本机已知的几个端口（isKnownLocalTextEndpoint）" },
  "electron/localRuntime/localTextEndpoints.ts": LOCAL_SERVICE,
  "electron/localRuntime/localAiExternalProbe.ts": LOCAL_SERVICE,
  "electron/localSpeech/localSpeechServer.ts": LOCAL_SERVICE,
  "electron/capabilityCore/mcpHttpDesktop.ts": LOCAL_SERVICE,
  "electron/comfyui/capabilityStore.ts": COMFYUI,
  "electron/comfyuiObjectInfo.ts": COMFYUI,
  "electron/comfyuiProbe.ts": COMFYUI,
  "electron/comfyuiProgressSocket.ts": COMFYUI,
  "electron/comfyuiTemplates.ts": COMFYUI,
  "electron/integrationCertification/integrationSessionComfyHistory.ts": COMFYUI,

  "electron/assets/localAssetFile.ts": { free: "把参考素材传到供应商的上传口；计费在后面那张生成单上，那张走 runTask" },
  "electron/assets/providerMediaFetch.ts": RESULT_DOWNLOAD,
  "electron/capabilityCore/generationOutputMaterializer.ts": RESULT_DOWNLOAD,
  "electron/providerAdapter/certificationMedia.ts": RESULT_DOWNLOAD,
  "electron/video/extractVideoFrame.ts": RESULT_DOWNLOAD,
  "electron/ai/modelImageInput.ts": RESULT_DOWNLOAD,
  "electron/catalog/dreaminaInputFiles.ts": RESULT_DOWNLOAD,
  "electron/downloads/verifiedAssetCache.ts": RESULT_DOWNLOAD,
  "electron/promptLibrary/promptLibraryStore.ts": PUBLIC_PAGE,
  "electron/providerAdapter/docsDiscovery.ts": PUBLIC_PAGE,
  "electron/providerAdapter/providedDocs.ts": PUBLIC_PAGE,
  "electron/update/pausedFeaturesFeed.ts": PUBLIC_PAGE,
  "electron/proxyProbe.ts": { free: "测代理通不通，打公开的连通性地址" },
  "electron/telemetry/intakeClient.ts": { free: "发到 Nomi 自己的反馈接收端" },

  "electron/agentLane/laneDesktopRuntime.ts": { free: "和助手说话本身：创作者按下发送就是这一笔，不进制作账本；助手要生成时仍走 Run" },
  "electron/agentLane/laneModelProvider.mts": { free: "同上，助手对话的传输" },

  "electron/hardenedFetch.ts": { free: "统一出口自己" },
  "electron/vendor/vendorBaseFallback.ts": { free: "统一出口自己；换线前只打零费用探测，付费请求只在证明没写出去时重发" },
  "electron/vendor/vendorHttp.ts": { free: "统一出口自己" },
  "electron/ai/modelCallFetch.ts": { free: "统一出口自己" },
  "electron/capabilityCore/mcpRpcTransportTestUtils.ts": { free: "测试工具，只连本机回环" },
  "electron/capabilityCore/resultLandingTestUtils.ts": { free: "测试工具" },
};
/** 一道真准入长什么样：过付费闸，或向账本要一单。 */
const ADMISSION = /\b(?:spendGate|placeAppOrder|claimAppTask|assertApprovedPayload|expectedProviderRequestHash)\b/;

const CHILD_MODULES = new Set(["child_process", "node:child_process"]);
const SYNC_CHILD = new Set(["spawnSync", "execSync", "execFileSync"]);
const NET_MODULES = new Set(["net", "node:net", "tls", "node:tls"]);

// Windows Electron 沿用宿主的只读 stdin。单独登记，避免同文件以后新增真正的连接时被文件级去重掩盖。
function isInheritedStdin(node: ts.NewExpression): boolean {
  if (!ts.isIdentifier(node.expression) || node.expression.text !== "Socket" || node.arguments?.length !== 1) return false;
  const options = node.arguments[0];
  if (!ts.isObjectLiteralExpression(options) || options.properties.length !== 3) return false;
  const fields = new Map<string, string>();
  for (const field of options.properties) {
    if (!ts.isPropertyAssignment(field) || !ts.isIdentifier(field.name)) return false;
    fields.set(field.name.text, field.initializer.getText());
  }
  return fields.get("fd") === "0" && fields.get("readable") === "true" && fields.get("writable") === "false";
}

function moduleOf(node: ts.Node): string | undefined {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && !node.importClause?.isTypeOnly) return node.moduleSpecifier.text;
  if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])
    && ((ts.isIdentifier(node.expression) && node.expression.text === "require") || node.expression.kind === ts.SyntaxKind.ImportKeyword)) {
    return node.arguments[0].text;
  }
  return undefined;
}

export function egressPrimitives(file: string, source: string): Set<Primitive> {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = new Set<Primitive>();
  let importsChild = false;
  let importsNet = false;
  let electronNet = false;
  const visit = (node: ts.Node) => {
    const module = moduleOf(node);
    if (module && CHILD_MODULES.has(module)) importsChild = true;
    if (module && NET_MODULES.has(module)) importsNet = true;
    if (module === "ws") found.add("websocket");
    if (module === "worker_threads" || module === "node:worker_threads") found.add("isolated-runtime");
    if (module?.startsWith("@ai-sdk/")) found.add("ai-sdk");
    if (module === "electron" && ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) {
        const name = (element.propertyName ?? element.name).text;
        if (name === "net") electronNet = true;
        if (name === "utilityProcess") found.add("isolated-runtime");
      }
    }
    if (ts.isIdentifier(node) && SYNC_CHILD.has(node.text)) found.add("child-process-sync");
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "WebSocket") found.add("websocket");
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      const target = node.expression.expression.getText(ast);
      if (name === "fetch" && /(^|\.)session$/.test(target)) found.add("chromium-net");
      if (electronNet && target === "net" && (name === "request" || name === "fetch")) found.add("chromium-net");
      if (importsNet && (name === "connect" || name === "createConnection")) found.add("raw-socket");
    }
    if (ts.isNewExpression(node) && importsNet && /(^|\.)Socket$/.test(node.expression.getText(ast))) {
      found.add(isInheritedStdin(node) ? "inherited-stdin" : "raw-socket");
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  if (importsChild) found.add("child-process");
  else found.delete("child-process-sync");
  return found;
}

/** 这个文件伸手拿了哪几个发请求的函数（静态、动态导入和转出都算；只拿类型不算）。 */
export function httpSendersTaken(file: string, source: string): string[] {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const taken = new Set<string>();
  const take = (name: string) => { if (HTTP_SENDER_NAMES.has(name)) taken.add(name); };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      for (const element of node.importClause.namedBindings.elements) if (!element.isTypeOnly) take((element.propertyName ?? element.name).text);
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const element of node.exportClause.elements) take((element.propertyName ?? element.name).text);
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) take((node.propertyName ?? node.name).getText(ast));
    if (ts.isPropertyAccessExpression(node)) take(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return [...taken];
}

function productionSources(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules") walk(full); continue; }
      if (/\.(?:ts|mts|cts|js|mjs|cjs)$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(root, "electron"));
  return files;
}

const repoRoot = path.resolve(__dirname, "..");

describe("不经 appFetch 的出网口全部登记（派发账看得见，或不在付费派发里）", () => {
  const found = new Map<string, Primitive>();
  for (const file of productionSources(repoRoot)) {
    const rel = path.relative(repoRoot, file).split(path.sep).join("/");
    for (const primitive of egressPrimitives(rel, fs.readFileSync(file, "utf8"))) found.set(`${rel}#${primitive}`, primitive);
  }

  it("每一个出网口都有登记", () => {
    const missing = [...found.keys()].filter((key) => !REGISTRY[key]);
    expect(missing, "新的不经 appFetch 的出网口：在付费派发里就要让派发账看得见（或改走 appFetch），否则在这里写清为什么不在付费派发里").toEqual([]);
  });

  it("登记表不烂：登记了的出网口代码里都还在", () => {
    expect(Object.keys(REGISTRY).filter((key) => !found.has(key))).toEqual([]);
  });

  it("只有异步子进程能登记成 ledger（只有它有诊断通道替它记账）", () => {
    const wrong = Object.entries(REGISTRY).filter(([key, entry]) => entry.disposition === "ledger" && found.get(key) !== "child-process");
    expect(wrong.map(([key]) => key)).toEqual([]);
  });

  it("继承标准输入不等于获准联网，同文件另建连接仍要登记", () => {
    const stdin = `import { Socket } from "node:net"; const input = new Socket({ fd: 0, readable: true, writable: false })`;
    expect([...egressPrimitives("a.ts", stdin)]).toEqual(["inherited-stdin"]);
    expect([...egressPrimitives("a.ts", stdin.replace("writable: false", "writable: true"))]).toEqual(["raw-socket"]);
    expect([...egressPrimitives("a.ts", stdin.replace("fd: 0", "fd: 1"))]).toEqual(["raw-socket"]);
    expect([...egressPrimitives("a.ts", `${stdin}; input.connect(1234)`)]).toEqual(["inherited-stdin", "raw-socket"]);
  });

  it("扫描器认得出每一种出网口（先验它会红）", () => {
    expect([...egressPrimitives("a.ts", `import { spawnSync } from "node:child_process"; spawnSync("x")`)].sort()).toEqual(["child-process", "child-process-sync"]);
    expect([...egressPrimitives("a.ts", `const ws = new WebSocket("wss://x")`)]).toEqual(["websocket"]);
    expect([...egressPrimitives("a.ts", `win.webContents.session.fetch("https://x")`)]).toEqual(["chromium-net"]);
    expect([...egressPrimitives("a.ts", `import { net } from "electron"; net.request("https://x")`)]).toEqual(["chromium-net"]);
    expect([...egressPrimitives("a.ts", `import tls from "node:tls"; tls.connect(443, "x")`)]).toEqual(["raw-socket"]);
    expect([...egressPrimitives("a.ts", `import { utilityProcess } from "electron"`)]).toEqual(["isolated-runtime"]);
    expect([...egressPrimitives("a.ts", `import { createOpenAI } from "@ai-sdk/openai"`)]).toEqual(["ai-sdk"]);
    expect([...egressPrimitives("a.ts", `import type { AddressInfo } from "node:net"; /re/.exec("x")`)]).toEqual([]);
  });
});

describe("每个能发 HTTP 请求的文件都说清花不花钱", () => {
  const senders = productionSources(repoRoot)
    .map((file) => ({ file: path.relative(repoRoot, file).split(path.sep).join("/"), source: fs.readFileSync(file, "utf8") }))
    .filter(({ file, source }) => httpSendersTaken(file, source).length > 0)
    .map(({ file }) => file);

  it("新加一个会发请求的文件没登记就红；登记了代码里已经没有的也红", () => {
    expect(senders.filter((file) => !HTTP_SENDERS[file]), "会花钱的先过准入（runTask / placeAppOrder），登记写 behind；不花钱的写 free 和为什么").toEqual([]);
    expect(Object.keys(HTTP_SENDERS).filter((file) => !senders.includes(file))).toEqual([]);
  });

  it("写了 behind 的，那个文件里真有一道准入", () => {
    const gates = [...new Set(Object.values(HTTP_SENDERS).flatMap((sender) => ("behind" in sender ? [sender.behind] : [])))];
    expect(gates.filter((file) => !ADMISSION.test(fs.readFileSync(path.join(repoRoot, file), "utf8")))).toEqual([]);
  });

  it("扫描器认得出每一种拿法（先验它会红）", () => {
    expect(httpSendersTaken("a.ts", `import { appFetch as send } from "../appFetch"`)).toEqual(["appFetch"]);
    expect(httpSendersTaken("a.ts", `const { executeProfileOperation } = await import("../runtime")`)).toEqual(["executeProfileOperation"]);
    expect(httpSendersTaken("a.ts", `(await import("../vendor/vendorHttp")).requestJson(vendor)`)).toEqual(["requestJson"]);
    expect(httpSendersTaken("a.ts", `export { hardenedFetch } from "../hardenedFetch"`)).toEqual(["hardenedFetch"]);
    expect(httpSendersTaken("a.ts", `import type { requestJson } from "../vendor/vendorHttp"; import { type appFetch } from "../appFetch"`)).toEqual([]);
  });
});
