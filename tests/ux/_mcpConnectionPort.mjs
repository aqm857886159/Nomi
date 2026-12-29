import { once } from 'node:events'
import { createServer } from 'node:net'

// A new host reads its entry in a separate process. Give this isolated app a
// concrete loopback port it can write there, without occupying the user's port.
export async function isolatedMcpPort() {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await listener[Symbol.asyncDispose]()
  return String(port)
}
