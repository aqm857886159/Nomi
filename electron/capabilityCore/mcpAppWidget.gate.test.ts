// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOMI_LIVE_DRAFT_WIDGET_HTML } from "./mcpAppWidget";

// 对话里那张活面板的「批准」按钮：选中项、在途、失败提示都只属于屏幕上这一道门。
// 真跑面板自己的脚本（jsdom），只替宿主收发消息。

type Sent = { id?: string; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };

let sent: Sent[] = [];

function host(data: unknown): void {
  window.dispatchEvent(new MessageEvent("message", { data }));
}

function show(gateId: string, candidates: string[]): void {
  host({
    method: "ui/notifications/tool-result",
    params: { structuredContent: { nomiRun: {
      kind: "production", projectId: "project-1", runId: "run-1", status: "running",
      gate: { gateId, kind: "direction", title: gateId, candidates: candidates.map((key) => ({ key, title: key })) },
    } } },
  });
}

const button = () => document.getElementById("decideBtn") as HTMLButtonElement | null;
const decisions = () => sent.filter((message) => message.method === "tools/call");
const picked = () => document.querySelector(".cand.sel")?.getAttribute("data-key");

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  vi.spyOn(window.parent, "postMessage").mockImplementation(((message: Sent) => { sent.push(message); }) as never);
  const html = NOMI_LIVE_DRAFT_WIDGET_HTML;
  document.body.innerHTML = /<body>([\s\S]*?)<script>/.exec(html)![1];
  new Function(/<script>([\s\S]*?)<\/script>/.exec(html)![1])();
  host({ method: "ui/notifications/tool-input", params: { arguments: { projectId: "project-1", leaseHandle: "lease-1" } } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("活面板的批准按钮只认屏幕上这一道门", () => {
  it("点了甲门、换成乙门：甲的回信和计时器都动不了乙，乙照样点得了、交的是乙自己的选项", () => {
    show("gate-a", ["studio", "street"]);
    (document.querySelector('[data-key="street"]') as HTMLButtonElement).click();
    button()!.click();
    expect(decisions()).toHaveLength(1);
    expect(decisions()[0].params?.arguments).toMatchObject({ gateId: "gate-a", choiceKey: "street" });
    expect(button()!.disabled).toBe(true);

    show("gate-b", ["night", "day"]);
    expect(button()!.disabled).toBe(false);
    expect(picked()).toBe("night");
    host({ jsonrpc: "2.0", id: decisions()[0].id, result: {} });
    expect(document.getElementById("gate")!.hidden).toBe(false);
    expect(button()).not.toBeNull();

    button()!.click();
    expect(decisions()).toHaveLength(2);
    expect(decisions()[1].params?.arguments).toMatchObject({ gateId: "gate-b", choiceKey: "night" });
    vi.advanceTimersByTime(7_999);
    expect(button()!.disabled).toBe(true); // 乙自己的 8 秒还没到
    host({ jsonrpc: "2.0", id: decisions()[1].id, result: {} });
    expect(document.getElementById("gate")!.hidden).toBe(true);
  });

  it("同一道门：连点只交一次；宿主不回话，8 秒后按钮放开并说明去 Nomi 里批", () => {
    show("gate-a", ["studio"]);
    button()!.click();
    button()!.click();
    expect(decisions()).toHaveLength(1);
    vi.advanceTimersByTime(8_000);
    expect(button()!.disabled).toBe(false);
    expect(document.querySelector(".gate-hint")?.textContent).toBeTruthy();
  });

  it("8 秒后才到的成功回信照样算数，不留着「没成」", () => {
    show("gate-a", ["studio"]);
    button()!.click();
    vi.advanceTimersByTime(8_000);
    host({ jsonrpc: "2.0", id: decisions()[0].id, result: {} });
    expect(document.getElementById("gate")!.hidden).toBe(true);
  });
});
