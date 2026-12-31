import fs from 'node:fs'
import { vi } from 'vitest'

/** Windows may report an inaccessible directory as absent during a separate existence check. */
export async function withUnreadableRunDirectory(dir: string, code: 'EIO' | 'EACCES', check: () => void | Promise<void>) {
  const exists = fs.existsSync
  const readdir = fs.readdirSync
  const probe = vi.spyOn(fs, 'existsSync').mockImplementation(file => file === dir ? false : exists(file))
  const listing = vi.spyOn(fs, 'readdirSync').mockImplementation((file, options) => {
    if (file === dir) throw Object.assign(new Error('directory unavailable'), { code })
    return readdir(file, options)
  })
  try {
    await check()
  } finally {
    listing.mockRestore()
    probe.mockRestore()
  }
}
