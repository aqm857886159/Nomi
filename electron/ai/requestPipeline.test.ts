import { describe, it, expect } from "vitest";
import {
  appendQueryParams,
  authHeaders,
  authQueryParams,
  buildHttpRequest,
  buildTemplateContext,
  extractTaskId,
  joinUrl,
  looksLikeLogicalError,
  renderTemplateString,
  renderTemplateValue,
} from "./requestPipeline";
import { hasReturnedTaskId } from "../tasks/responseParsing";

// These tests lock down the SINGLE request-building pipeline shared by
// production (runtime.ts) and the onboarding wizard test-curl (tools.ts).
// Every drift bug we hit (param mismatch, 401, 422 "recordInfo is null")
// is a case where these two used to disagree — so this file is the contract.

describe("extractTaskId", () => {
  it("reads kie's data.taskId envelope (the 422 'recordInfo is null' root cause)", () => {
    const createResponse = { code: 200, msg: "success", data: { taskId: "kie-abc-123" } };
    expect(extractTaskId(createResponse)).toBe("kie-abc-123");
  });

  it("prefers an explicit response_mapping path when given", () => {
    const resp = { data: { task_id: "envelope", custom: { id: "explicit" } } };
    expect(extractTaskId(resp, "data.custom.id")).toBe("explicit");
  });

  it("falls back to top-level id/taskId/jobId", () => {
    expect(extractTaskId({ id: "top" })).toBe("top");
    expect(extractTaskId({ taskId: "t" })).toBe("t");
    expect(extractTaskId({ jobId: "j" })).toBe("j");
  });

  it("returns empty string when no id is present (so caller can use a fallback)", () => {
    expect(extractTaskId({ msg: "no id here" })).toBe("");
    expect(extractTaskId(null)).toBe("");
    expect(extractTaskId("string")).toBe("");
  });

  it("recognizes array task handles without promoting unrelated asset ids", () => {
    expect(extractTaskId({
      data: [{ task_id: "t-1" }],
    })).toBe("t-1");

    expect(extractTaskId({
      data: [null, {}, [{ data: [{ taskId: "t-2" }] }]],
    })).toBe("t-2");

    expect(extractTaskId({
      data: { data: [[{ jobId: 17 }]] },
    })).toBe("17");

    expect(extractTaskId({
      data: { data: { task_id: "t-nested" } },
    })).toBe("t-nested");

    expect(hasReturnedTaskId(
      { request_id: "hf-1" },
      { response_mapping: { task_id: "request_id" } },
    )).toBe(true);
    expect(hasReturnedTaskId({ request_id: "trace-only" })).toBe(false);

    expect(extractTaskId({
      data: [{ task_id: "implicit", custom: { id: "explicit" } }],
    }, "data.0.custom.id")).toBe("explicit");

    const ambiguous = { data: [{ id: "t-3" }] };
    expect(hasReturnedTaskId(ambiguous)).toBe(true);
    expect(extractTaskId(ambiguous, "data.0.id")).toBe("t-3");

    expect(extractTaskId({
      data: [{ id: "asset-1", url: "https://example.test/a.png" }],
    })).toBe("");

    expect(hasReturnedTaskId({
      data: [
        null,
        { task_id: "   " },
        { taskId: false },
        { jobId: {} },
        { assets: [{ id: "asset-1" }] },
        { metadata: { task_id: "diagnostic" } },
      ],
    })).toBe(false);
  });
});

describe("authHeaders", () => {
  it("bearer", () => {
    expect(authHeaders({ authType: "bearer" }, "KEY")).toEqual({ Authorization: "Bearer KEY" });
  });
  it("x-api-key with custom header name", () => {
    expect(authHeaders({ authType: "x-api-key", headerName: "X-Custom" }, "KEY")).toEqual({ "X-Custom": "KEY" });
  });
  it("x-api-key default header name", () => {
    expect(authHeaders({ authType: "x-api-key" }, "KEY")).toEqual({ "X-API-Key": "KEY" });
  });
  it("none/query carry no header", () => {
    expect(authHeaders({ authType: "none" }, "KEY")).toEqual({});
    expect(authHeaders({ authType: "query" }, "KEY")).toEqual({});
  });
  it("no key → no header (avoids `Authorization: Bearer ` empty)", () => {
    expect(authHeaders({ authType: "bearer" }, "")).toEqual({});
  });
  it("declared scheme replaces Bearer (Higgsfield 的 `Key id:secret`)", () => {
    expect(authHeaders({ authType: "bearer", scheme: "Key" }, "id:secret")).toEqual({ Authorization: "Key id:secret" });
  });
});

describe("authQueryParams", () => {
  it("only emits for query auth", () => {
    expect(authQueryParams({ authType: "query", queryParam: "api_key" }, "KEY")).toEqual({ api_key: "KEY" });
    expect(authQueryParams({ authType: "bearer" }, "KEY")).toEqual({});
  });
});

describe("template rendering", () => {
  const ctx = buildTemplateContext({
    request: { prompt: "a cat" },
    params: { aspect_ratio: "16:9", input_urls: ["http://x/y.png"], content_items: [{ type: "image_url", image_url: { url: "http://x/y.png" } }] },
    model: { displayName: "GPT Image" },
    modelKey: "gpt-image-2",
    apiKey: "SECRET",
    providerMeta: { task_id: "T-1" },
  });

  it("exposes user_api_key AND account.* (the 401 fix — both names resolve)", () => {
    expect(renderTemplateString("{{user_api_key}}", ctx)).toBe("SECRET");
    expect(renderTemplateString("{{account.api_key}}", ctx)).toBe("SECRET");
    expect(renderTemplateString("Bearer {{user_api_key}}", ctx)).toBe("Bearer SECRET");
  });

  it("exposes modelKey and model_key (both placeholder styles used in catalog)", () => {
    expect(renderTemplateString("{{model.modelKey}}", ctx)).toBe("gpt-image-2");
    expect(renderTemplateString("{{model.model_key}}", ctx)).toBe("gpt-image-2");
  });

  it("resolves request + params + providerMeta paths", () => {
    expect(renderTemplateString("{{request.prompt}}", ctx)).toBe("a cat");
    expect(renderTemplateString("{{request.params.aspect_ratio}}", ctx)).toBe("16:9");
    expect(renderTemplateString("{{providerMeta.task_id}}", ctx)).toBe("T-1");
  });

  it("exact-match passthrough preserves arrays/objects (not stringified)", () => {
    expect(renderTemplateValue("{{request.params.input_urls}}", ctx)).toEqual(["http://x/y.png"]);
  });

  it("expands exact-placeholder arrays for content item composition only", () => {
    expect(renderTemplateValue([{ type: "text", text: "{{request.prompt}}" }, "{{request.params.content_items}}"], ctx)).toEqual([
      { type: "text", text: "a cat" },
      { type: "image_url", image_url: { url: "http://x/y.png" } },
    ]);
    expect(renderTemplateValue([["literal"], "{{request.params.input_urls}}"], ctx)).toEqual([["literal"], "http://x/y.png"]);
  });

  it("missing placeholder renders empty string inline", () => {
    expect(renderTemplateString("x={{request.params.nope}}", ctx)).toBe("x=");
  });
});

describe("joinUrl", () => {
  it("joins relative path", () => {
    expect(joinUrl("https://api.kie.ai", "/api/v1/jobs/createTask")).toBe("https://api.kie.ai/api/v1/jobs/createTask");
  });
  it("strips trailing slash on base", () => {
    expect(joinUrl("https://api.kie.ai/", "/x")).toBe("https://api.kie.ai/x");
  });
  it("passes through absolute path", () => {
    expect(joinUrl("https://api.kie.ai", "https://other.com/z")).toBe("https://other.com/z");
  });
  it("does not double-append when base already ends with path", () => {
    expect(joinUrl("https://api.example.com/v1", "/v1")).toBe("https://api.example.com/v1");
  });
  it("collapses duplicate /v1 when base ends in a version segment (code-newcli-com 404 根因)", () => {
    // base 末尾已带版本段 + op path 以 /v1/ 开头 → 不能拼成 .../v1/v1/...
    expect(joinUrl("https://code.newcli.com/codex/v1", "/v1/images/generations")).toBe(
      "https://code.newcli.com/codex/v1/images/generations",
    );
    expect(joinUrl("https://api.deepseek.com/v1/", "/v1/images/generations")).toBe(
      "https://api.deepseek.com/v1/images/generations",
    );
  });
  it("does NOT collapse when base has no version segment or path is not /v1/* (火山/kie 不受影响)", () => {
    // 火山：base 不带版本段，path 自带 /api/v3 → URL 本就正确
    expect(joinUrl("https://ark.cn-beijing.volces.com", "/api/v3/images/generations")).toBe(
      "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    );
    // kie：path 不以 /v1/ 开头 → 不去重
    expect(joinUrl("https://api.kie.ai", "/api/v1/jobs/createTask")).toBe("https://api.kie.ai/api/v1/jobs/createTask");
  });
});

describe("appendQueryParams", () => {
  it("appends and skips empty/null values", () => {
    expect(appendQueryParams("https://h/p", { taskId: "T", empty: "", nil: null })).toBe("https://h/p?taskId=T");
  });
});

describe("looksLikeLogicalError", () => {
  it("detects { code: 4xx } HTTP-200 envelopes", () => {
    expect(looksLikeLogicalError({ code: 422, msg: "bad" })).toBe(422);
    expect(looksLikeLogicalError({ code: "404" })).toBe(404);
  });
  it("字符串 code 不限 3 位：4 位业务码（如 \"1004\"）也是逻辑错，不许漏判成成功", () => {
    // 修复前 /^\d{3}$/ 漏掉 4 位 → 200 空壳体当成功流进结果构造（errorCode 分支早有 /^\d+$/，同文件两分支口径不一）。
    expect(looksLikeLogicalError({ code: "1004", msg: "quota denied" })).toBe(1004);
  });
  it("ignores success codes", () => {
    expect(looksLikeLogicalError({ code: 200 })).toBeNull();
    expect(looksLikeLogicalError({ data: {} })).toBeNull();
  });
  it("detects RunningHub { errorCode, errorMessage } 200-envelopes（真机实测 1014/1007/1001）", () => {
    expect(looksLikeLogicalError({ taskId: "", errorCode: "1014", errorMessage: "Access Denied: Enterprise key only" })).toBe(1014);
    expect(looksLikeLogicalError({ errorCode: "1007", errorMessage: "field required" })).toBe(1007);
    expect(looksLikeLogicalError({ errorCode: 1001 })).toBe(1001);
  });
  it("ignores RunningHub success errorCode 0/空", () => {
    expect(looksLikeLogicalError({ taskId: "abc", errorCode: "0" })).toBeNull();
    expect(looksLikeLogicalError({ taskId: "abc", errorCode: 0 })).toBeNull();
    expect(looksLikeLogicalError({ taskId: "abc", errorCode: "" })).toBeNull();
  });
});

describe("buildHttpRequest — the create POST (kie text_to_image)", () => {
  const operation = {
    method: "POST",
    path: "/api/v1/jobs/createTask",
    headers: { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" },
    body: { model: "{{model.modelKey}}", input: { prompt: "{{request.prompt}}", aspect_ratio: "{{request.params.aspect_ratio}}" } },
  };
  const context = buildTemplateContext({
    request: { prompt: "a dog" },
    params: { aspect_ratio: "1:1" },
    model: {},
    modelKey: "gpt-image-2",
    apiKey: "SECRET",
  });
  const built = buildHttpRequest({ baseUrl: "https://api.kie.ai", authType: "bearer", apiKey: "SECRET", context, operation });

  it("resolves the auth header (no empty Bearer)", () => {
    expect(built.headers.Authorization).toBe("Bearer SECRET");
  });
  it("builds the absolute url", () => {
    expect(built.url).toBe("https://api.kie.ai/api/v1/jobs/createTask");
  });
  it("renders the body template", () => {
    expect(built.body).toEqual({ model: "gpt-image-2", input: { prompt: "a dog", aspect_ratio: "1:1" } });
  });
  it("redacts secrets in preview", () => {
    expect(built.preview.headers.Authorization).toBe("[redacted]");
  });
});

describe("buildHttpRequest — auth header fallback + override semantics", () => {
  const context = buildTemplateContext({ request: {}, params: {}, model: {}, modelKey: "m", apiKey: "SECRET" });

  it("applies authHeaders when the mapping declares no Authorization header", () => {
    const built = buildHttpRequest({ baseUrl: "https://h", authType: "bearer", apiKey: "SECRET", context, operation: { method: "POST", path: "/p", body: { a: 1 } } });
    expect(built.headers.Authorization).toBe("Bearer SECRET");
  });

  it("a resolved mapping Authorization header overrides authHeaders", () => {
    const built = buildHttpRequest({
      baseUrl: "https://h",
      authType: "bearer",
      apiKey: "SECRET",
      context,
      operation: { method: "POST", path: "/p", headers: { Authorization: "Bearer {{user_api_key}}" }, body: { a: 1 } },
    });
    // Both resolve to the same value — the point is it's never empty.
    expect(built.headers.Authorization).toBe("Bearer SECRET");
  });
});

describe("buildHttpRequest — vendor extraHeaders (relay/proxy gateway auth)", () => {
  const context = buildTemplateContext({ request: {}, params: {}, model: {}, modelKey: "m", apiKey: "SECRET" });

  it("injects extraHeaders into the request (image/video profile path now carries them)", () => {
    const built = buildHttpRequest({
      baseUrl: "https://relay",
      authType: "bearer",
      apiKey: "SECRET",
      context,
      operation: { method: "POST", path: "/p", body: { a: 1 } },
      extraHeaders: { "HTTP-Referer": "https://nomi.app", "X-Title": "Nomi" },
    });
    expect(built.headers.Authorization).toBe("Bearer SECRET");
    expect(built.headers["HTTP-Referer"]).toBe("https://nomi.app");
    expect(built.headers["X-Title"]).toBe("Nomi");
  });

  it("an explicit mapping header overrides an extraHeader of the same name", () => {
    const built = buildHttpRequest({
      baseUrl: "https://relay",
      authType: "bearer",
      apiKey: "SECRET",
      context,
      operation: { method: "POST", path: "/p", headers: { "X-Title": "from-mapping" }, body: { a: 1 } },
      extraHeaders: { "X-Title": "from-extra" },
    });
    expect(built.headers["X-Title"]).toBe("from-mapping");
  });

  it("redacts custom auth headers and encoded query secrets from the returned preview only", () => {
    const secret = "opaque+Credential/Value=987654%";
    const secretContext = buildTemplateContext({ request: {}, params: {}, model: {}, modelKey: "m", apiKey: secret });
    const built = buildHttpRequest({
      baseUrl: "https://relay",
      authType: "query",
      authHeaderName: "X-Workspace-Auth",
      apiKey: secret,
      context: secretContext,
      operation: {
        method: "GET",
        path: "/p",
        headers: { "X-Workspace-Auth": "{{user_api_key}}", "X-Ordinary": "ordinary-header-secret" },
        query: { credential: "{{user_api_key}}", ordinary: "ordinary-query-marker" },
      },
      extraHeaders: { "X-Relay-Token": secret },
    });

    const preview = JSON.stringify(built.preview);
    expect(built.headers["X-Workspace-Auth"]).toBe(secret);
    expect(built.query.credential).toBe(secret);
    expect(preview).toContain("ordinary-query-marker");
    expect(preview).not.toContain("ordinary-header-secret");
    expect(preview).not.toContain(secret);
    expect(preview).not.toContain(encodeURIComponent(secret));
    expect(preview).not.toContain(new URLSearchParams({ credential: secret }).toString().slice("credential=".length));
  });

  it("treats every non-public gateway header value as sensitive regardless of its name", () => {
    const workspaceSecret = "SENTINEL-CUSTOM-HEADER-SECRET";
    const randomNameSecret = "RANDOM-NAMED-HEADER-SECRET";
    const built = buildHttpRequest({
      baseUrl: "https://relay",
      authType: "none",
      apiKey: "",
      context,
      operation: {
        method: "POST",
        path: "/p",
        body: { a: 1 },
      },
      extraHeaders: {
        "X-Workspace": workspaceSecret,
        "X-Random-Gateway-Field": randomNameSecret,
        Accept: "SENTINEL-USER-CONFIGURED-ACCEPT",
        "User-Agent": "SENTINEL-USER-CONFIGURED-AGENT",
      },
    });

    expect(built.headers["X-Workspace"]).toBe(workspaceSecret);
    expect(built.headers["X-Random-Gateway-Field"]).toBe(randomNameSecret);
    expect(built.preview.headers["X-Workspace"]).toBe("[redacted]");
    expect(built.preview.headers["X-Random-Gateway-Field"]).toBe("[redacted]");
    expect(built.preview.headers["Content-Type"]).toBe("application/json");
    expect(built.preview.headers.Accept).toBe("[redacted]");
    expect(built.preview.headers["User-Agent"]).toBe("[redacted]");
    const preview = JSON.stringify(built.preview);
    for (const secret of [workspaceSecret, randomNameSecret, "SENTINEL-USER-CONFIGURED-ACCEPT", "SENTINEL-USER-CONFIGURED-AGENT"]) {
      expect(preview).not.toContain(secret);
      expect(preview).not.toContain(encodeURIComponent(secret));
    }
  });

  it("no extraHeaders → headers unchanged (zero-cost when none set)", () => {
    const built = buildHttpRequest({
      baseUrl: "https://relay",
      authType: "bearer",
      apiKey: "SECRET",
      context,
      operation: { method: "POST", path: "/p", body: { a: 1 } },
    });
    expect(Object.keys(built.headers).sort()).toEqual(["Authorization", "Content-Type"]);
  });
});

describe("buildHttpRequest — the query GET (kie recordInfo poll)", () => {
  const operation = {
    method: "GET",
    path: "/api/v1/jobs/recordInfo",
    headers: { Authorization: "Bearer {{user_api_key}}" },
    query: { taskId: "{{providerMeta.task_id}}" },
  };
  const context = buildTemplateContext({
    request: {},
    params: {},
    model: {},
    modelKey: "m",
    apiKey: "SECRET",
    providerMeta: { task_id: "kie-abc-123" },
  });
  const built = buildHttpRequest({ baseUrl: "https://api.kie.ai", authType: "bearer", apiKey: "SECRET", context, operation });

  it("renders the real task id into the query (not a fabricated fallback)", () => {
    expect(built.query).toEqual({ taskId: "kie-abc-123" });
    expect(appendQueryParams(built.url, built.query)).toBe("https://api.kie.ai/api/v1/jobs/recordInfo?taskId=kie-abc-123");
  });
  it("adds no Content-Type to a GET with no body", () => {
    expect(Object.keys(built.headers).some((k) => k.toLowerCase() === "content-type")).toBe(false);
  });
});
