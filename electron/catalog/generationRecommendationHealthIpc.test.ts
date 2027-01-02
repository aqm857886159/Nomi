import { describe, expect, it, vi } from 'vitest';
import { GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS as DAY } from '../shared/contracts/generationRecommendationHealth';
import { registerGenerationRecommendationHealthIpc, resolveRecommendationHealthUpdate } from './generationRecommendationHealthIpc';
import { registerAppWindow, setMainWindow } from '../appWindowRegistry';
import { UntrustedIpcSenderError } from '../ipcSenderGuard';

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload: unknown) => void>(),
  windows: new Map<unknown, unknown>(),
}));
vi.mock('electron', async (importOriginal) => ({
  ...await importOriginal<typeof import('electron')>(),
  BrowserWindow: { fromWebContents: (contents: unknown) => ipc.windows.get(contents) },
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => void) => ipc.handlers.set(channel, handler) },
}));

function windowEvent(id: number) {
  const url = 'file:///app/index.html';
  const mainFrame = { routingId: 1, url };
  const sender = { mainFrame, getURL: () => url, isDestroyed: () => false };
  const window = { id, webContents: sender, isDestroyed: () => false, once: () => undefined };
  ipc.windows.set(sender, window);
  return { window, event: { sender, senderFrame: mainFrame } };
}

const now = 1_700_000_000_000;
const until = now + DAY;
const catalog = () => [
  { vendorKey: 'kie', modelKey: 'gpt-image-2' },
  { vendorKey: 'apimart', modelKey: 'gpt-image-2' },
  { vendorKey: 'relay', modelKey: 'model::variant' },
  { vendorKey: 'ambiguous', modelKey: 'vendor::model' },
  { vendorKey: 'ambiguous::vendor', modelKey: 'model' },
];

describe('generation recommendation health IPC projection', () => {
  it('uses actual catalog pairs for v2 keys and ignores ambiguous, unknown or elapsed keys', () => {
    expect(resolveRecommendationHealthUpdate([
      { legacyKey: 'kie::gpt-image-2', until },
      { legacyKey: 'relay::model::variant', until },
      { legacyKey: 'ambiguous::vendor::model', until },
      { legacyKey: 'never-saved::gpt-image-2', until },
      { legacyKey: 'apimart::gpt-image-2', until: now },
    ], catalog, now)).toEqual([
      { vendorKey: 'kie', modelKey: 'gpt-image-2', until },
      { vendorKey: 'relay', modelKey: 'model::variant', until },
    ]);
  });

  it('registers a main-window-only update that passes just the exact catalog identity to its owner', () => {
    const update = vi.fn();
    registerGenerationRecommendationHealthIpc(update, catalog);
    const handler = ipc.handlers.get('nomi:model-catalog:recommendation-health:update')!;
    const main = windowEvent(101);
    const auxiliary = windowEvent(102);
    const payload = [{ legacyKey: 'kie::gpt-image-2', until: Date.now() + DAY - 1000 }];
    setMainWindow(main.window as never);
    registerAppWindow(auxiliary.window as never, 'app-surface', auxiliary.event.senderFrame.url);
    try {
      expect(() => handler(auxiliary.event, payload)).toThrow(UntrustedIpcSenderError);
      expect(() => handler({ ...main.event, senderFrame: { ...main.event.senderFrame, routingId: 2 } }, payload)).toThrow(UntrustedIpcSenderError);
      expect(update).not.toHaveBeenCalled();
      handler(main.event, payload);
      expect(update).toHaveBeenCalledExactlyOnceWith([{ vendorKey: 'kie', modelKey: 'gpt-image-2', until: payload[0].until }]);
    } finally {
      setMainWindow(null);
      ipc.windows.clear();
    }
  });

  it('validates incoming bounds and can clear without reading the catalog again', () => {
    const readCatalog = vi.fn(catalog);
    expect(() => resolveRecommendationHealthUpdate([{ legacyKey: 'kie::gpt-image-2', until: until + 1 }], readCatalog, now)).toThrow();
    expect(() => resolveRecommendationHealthUpdate([{ legacyKey: 1, until }], readCatalog, now)).toThrow();
    expect(resolveRecommendationHealthUpdate([], readCatalog, now)).toEqual([]);
    expect(readCatalog).not.toHaveBeenCalled();
  });
});
