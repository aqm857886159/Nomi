// 发给模型看的图，先缩到它看得清的大小（最长边 2000、base64 1 MiB 以内）。
// 缩图用底座自带的 `resizeImage`：pi 自己读图、附图默认就开着，这里照样用，不自己写。
// 2026-12-26 真任务：一张 4.6 MB 的产品图每一趟都原样重发，改一句背景 9 趟共约 55 MB。
// 只有 laneModelProvider 的出口调它：对话、单次提问、整理旧对话都从那里出去，新加的入口绕不过。素材原件不动，出图参考仍用原件。
import { createHash } from 'node:crypto';
import type { Context, ImageContent } from '@earendil-works/pi-ai';
import type { resizeImage as ResizeImage } from '@earendil-works/pi-coding-agent';
import { BoundedCache } from '../shared/boundedCache.js';

export const MODEL_IMAGE_LIMITS = { maxWidth: 2000, maxHeight: 2000, maxBytes: 1024 * 1024 };

/** 对话每一趟都带着前面的图：缩过的直接用，发出去的字节也才一模一样，供应商的前缀缓存接得上。 */
const sent = new BoundedCache<string, Promise<ImageContent>>({ maxEntries: 32 });
/** 一次只缩一张：pi 注明两个缩图线程的收尾和启动叠在一起会让 macOS 上的进程退出（earendil-works/pi#10695）。 */
let queue: Promise<unknown> = Promise.resolve();

async function shrink(image: ImageContent): Promise<ImageContent> {
  const url = new URL('./utils/image-resize.js', import.meta.resolve('@earendil-works/pi-coding-agent')).href;
  const { resizeImage } = await import(url) as { resizeImage: typeof ResizeImage };
  const result = await resizeImage(Buffer.from(image.data, 'base64'), image.mimeType, MODEL_IMAGE_LIMITS);
  // 解不开的格式 pi 回 null：原样发，让供应商说话，和没有这一步时一样。
  return result ? { ...image, data: result.data, mimeType: result.mimeType } : image;
}

function fit(image: ImageContent): Promise<ImageContent> {
  const key = createHash('sha256').update(image.mimeType).update(image.data).digest('hex');
  let fitted = sent.get(key);
  if (!fitted) {
    fitted = queue.then(() => shrink(image));
    queue = fitted.catch(() => undefined);
    sent.set(key, fitted);
  }
  return fitted;
}

export async function fitModelImages<Sent extends Context>(context: Sent): Promise<Sent> {
  const messages = await Promise.all(context.messages.map(async (message) => {
    if (message.role !== 'user' && message.role !== 'toolResult') return message;
    if (typeof message.content === 'string' || !message.content.some((part) => part.type === 'image')) return message;
    return { ...message, content: await Promise.all(message.content.map((part) => part.type === 'image' ? fit(part) : part)) };
  }));
  return { ...context, messages };
}
