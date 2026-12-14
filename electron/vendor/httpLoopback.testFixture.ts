import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { once } from "node:events";

type WireCall = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };

export async function withHttpLoopback(
  respond: (response: ServerResponse, attempt: number) => void,
  exercise: (origin: string, calls: WireCall[]) => Promise<void>,
) {
  const calls: WireCall[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
    respond(response, calls.length);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
    await exercise(`http://127.0.0.1:${address.port}`, calls);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
