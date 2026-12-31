import { expect, it } from "vitest";

import { generationStopOf, stopSentence, type StoppedShot } from "./storyboardRunFacts";

const shot = (number: number, more: Partial<StoppedShot> = {}): StoppedShot => ({ shotId: `shot-${number}`, number, ...more });

it.each([
  ["发了的和没发的分开说", { alreadySent: [shot(1), shot(3)], notSent: [shot(2)] },
    "Not stopped: shot 1, 3 already sent to the provider, cannot be recalled and will still be billed. Shot 2 was never sent and will not be."],
  ["同一镜两笔、画面图、参考卡、删掉的行都点名", { alreadySent: [shot(1), shot(1), shot(2, { frame: true }), { shotId: "zhou", name: "小周" }, shot(4, { removed: true })], notSent: [] },
    'Not stopped: shot 1 (2 generations), 4 (since removed from the storyboard), the frame image of shot 2, "小周" already sent to the provider, cannot be recalled and will still be billed.'],
  ["一笔都没发", { alreadySent: [], notSent: [shot(1)] }, "Stopped. Shot 1 was never sent and will not be."],
  ["本来就没有在跑的", { alreadySent: [], notSent: [] }, "Nothing was generating or waiting to be sent, so there was nothing to stop."],
])("停完那句话：%s", (_name, stop, sentence) => expect(stopSentence(stop)).toBe(sentence));

it("有一镜收没收下说不清：不说停了，也不说没花钱", () => {
  const stop = generationStopOf({ sent: [], unclear: [shot(1)], notSent: [shot(2)] });
  expect(stopSentence(stop)).toBe("Unclear: shot 1. The provider may have received it; it may still finish and be billed. Ask the user to check the provider dashboard. Shot 2 was never sent and will not be.");
  expect(stop.note).not.toMatch(/nothing was charged|cost nothing/i);
});
