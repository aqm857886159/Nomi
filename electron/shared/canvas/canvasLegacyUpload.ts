import { z } from 'zod'

// 旧导入的三方对照。只读结构身份，日志里的网址、文件位置和预览都不能拿来打开文件。
export const legacyUploadAsset = z.object({
  asset: z.object({
    id: z.string().regex(/^asset-[a-f0-9]{20}$/),
    projectId: z.string(),
    data: z.object({
      kind: z.literal('upload'),
      size: z.number().int().positive(),
      contentHash: z.string().regex(/^[a-f0-9]{64}$/),
      contentHashSize: z.number().optional(),
      contentType: z.string(),
      originalRelativePath: z.undefined().optional(),
      ownerNodeId: z.undefined().optional(),
      importAttemptId: z.undefined().optional(),
    }),
  }),
})

export type LegacyUploadReceipt = Readonly<{
  nodeId: string
  fileName: string
  position: { x: number; y: number }
  kind: 'image' | 'video'
  assetId: string
  contentHash: string
  size: number
  sharedNodeId: string
}>
