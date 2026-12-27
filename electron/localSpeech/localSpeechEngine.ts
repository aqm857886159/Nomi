/**
 * 本地转写 —— 一个引擎，几份素材一起用。
 *
 * 开一次引擎要一秒多：二十段两秒的镜头各开各的，光开就花掉四十多秒。所以同时在听的几份共用一个进程，
 * 一次只问它一件事；最后一份听完就关掉（`withEngine`），没有「忘了关」这回事。
 */
import pLimit from "p-limit";
import { localSpeechFailure } from "./localSpeechErrors";
import { LocalSpeechServer, type EngineFiles } from "./localSpeechServer";
import type { EngineSegment } from "./localSpeechSegments";

export class LocalSpeechEngine {
  users = 0;
  private readonly turn = pLimit(1);
  private readonly closed = new AbortController();
  private server: Promise<LocalSpeechServer> | null = null;

  constructor(private readonly files: EngineFiles) {}

  close(): void {
    this.closed.abort();
    void this.server?.then((server) => server.stop(), () => undefined);
  }

  /** 问引擎一件事：排队，没开就开。出了错就关掉，下一件重开——它崩过一次，谁再找都连不上。 */
  ask<T>(question: (server: LocalSpeechServer) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.turn(async () => {
      this.closed.signal.throwIfAborted();
      signal?.throwIfAborted();
      const server = (this.server ??= LocalSpeechServer.start(this.files, this.closed.signal));
      try {
        return await question(await server);
      } catch (error) {
        this.server = null;
        void server.then((broken) => broken.stop(), () => undefined);
        throw error;
      }
    });
  }

  /** 从 `spoken`（有人说话的那一截）认出是什么语言，再按它听写整段。 */
  hear(pcm: Uint8Array, spoken: Uint8Array, signal?: AbortSignal): Promise<{ language: string; segments: EngineSegment[] }> {
    return this.ask(async (server) => {
      const language = await server.language(spoken, signal);
      return { language, segments: await server.listen(pcm, language, signal) };
    }, signal);
  }
}

const engines = new Map<string, LocalSpeechEngine>();

/** 用一次引擎。正开着的就一起用，最后一个用完的（或停下的）把它关掉。停下当场就走，不等引擎把手上这块听完。 */
export async function withEngine<T>(files: EngineFiles, signal: AbortSignal | undefined, work: (engine: LocalSpeechEngine) => Promise<T>): Promise<T> {
  const engine = engines.get(files.modelPath) ?? new LocalSpeechEngine(files);
  engines.set(files.modelPath, engine);
  engine.users += 1;
  let stop: () => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => { stop = () => reject(localSpeechFailure("cancelled", "engine")); });
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([stopped, work(engine)]);
  } finally {
    signal?.removeEventListener("abort", stop);
    engine.users -= 1;
    if (engine.users === 0) {
      engines.delete(files.modelPath);
      engine.close();
    }
  }
}
