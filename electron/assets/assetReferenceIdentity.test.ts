import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assetIdentityOf,
  findProjectAssetById,
  persistedCacheSourceVersionFingerprint,
  persistedFileVersionFingerprint,
  persistedLocalFileVersionFingerprintSync,
  sessionSourceVersionFingerprint,
} from './assetReferenceIdentity';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('project asset identity traverses existing cursor pages', () => {
  const first = Array.from({ length: 500 }, (_, i) => ({ id: String(i) }));
  it('finds requested identity beyond item 500 without exposing other records', () => {
    const read = vi.fn((cursor: string | null) => cursor === null ? { items: first, cursor: '500' } : { items: [{ id: 'wanted' }], cursor: null });
    expect(findProjectAssetById('wanted', read)).toEqual({ id: 'wanted' });
    expect(read.mock.calls).toEqual([[null], ['500']]);
  });
  it('returns unavailable after all pages are exhausted', () => {
    expect(findProjectAssetById('missing', cursor => cursor === null ? { items: first, cursor: '500' } : { items: [], cursor: null })).toBeUndefined();
  });
  it('fails closed when malformed cursor repeats or cycles', () => {
    expect(() => findProjectAssetById('missing', () => ({ items: [], cursor: 'same' }))).toThrow('cursor_stalled');
    expect(() => findProjectAssetById('missing', cursor => ({ items: [], cursor: cursor === 'a' ? 'b' : 'a' }))).toThrow('cursor_stalled');
  });
});

describe('assetIdentityOf & persisted/session source version fingerprints', () => {
  it('streams SHA-256 asynchronously without calling fs.readFileSync and returns undefined for missing files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-asset-id-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'clip.mp4');
    const bytes = Buffer.from('streaming-video-payload-123456');
    fs.writeFileSync(file, bytes);

    const readSyncSpy = vi.spyOn(fs, 'readFileSync');
    try {
      const identity = await assetIdentityOf({ data: { absolutePath: file } });
      expect(identity).toEqual({
        contentHash: crypto.createHash('sha256').update(bytes).digest('hex'),
        version: 1,
      });
      expect(readSyncSpy).not.toHaveBeenCalled();
    } finally {
      readSyncSpy.mockRestore();
    }

    expect(await assetIdentityOf({ data: { absolutePath: path.join(dir, 'gone.mp4') } })).toBeUndefined();
  });

  it('changes sessionSourceVersionFingerprint when file content is replaced in place', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-asset-ver-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'source.mp4');
    fs.writeFileSync(file, 'first cut');
    const before = await sessionSourceVersionFingerprint(file);
    fs.writeFileSync(file, 'second longer cut');
    const after = await sessionSourceVersionFingerprint(file);
    expect(after).not.toBe(before);
  });

  it('keeps persisted file fingerprint strictly size+mtimeNs and preserves origin/main fallback conventions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-asset-persist-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'clip.mp4');
    fs.writeFileSync(file, 'persisted-bytes');
    const stat = fs.statSync(file, { bigint: true });

    expect(persistedFileVersionFingerprint(stat, file)).toBe(`file:${stat.size}:${stat.mtimeNs}:${file}`);
    expect(persistedLocalFileVersionFingerprintSync(file)).toBe(`file:${stat.size}:${stat.mtimeNs}:${file}`);
    expect(persistedLocalFileVersionFingerprintSync('https://cdn.example/a.mp4')).toBe('url:https://cdn.example/a.mp4');
    expect(await persistedCacheSourceVersionFingerprint('https://cdn.example/a.mp4')).toBe('https://cdn.example/a.mp4');
  });
});
