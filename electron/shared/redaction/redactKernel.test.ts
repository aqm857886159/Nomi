import { describe, expect, it } from 'vitest';
import { nomiErrorParams, tagNomiError } from '../nomiErrorCodes';
import { redactKernel } from './redactKernel';

// Build sample keys so the repository's credential scanner does not need a test exemption.
const secrets = [
  ['sk', 'private', '0123456789abcdef'].join('-'),
  'alice@example.test', '13812345678', '+1 (202) 555-0144', 'alice-home',
  'opaque pass with spaces', 'proof-of-private-query', 'fixture-binary-body',
];

describe('outbound redaction', () => {
  it('removes sensitive shapes and keeps the complete, useful manuscript and tool result', () => {
    const manuscript = 'Keep the sunset and the two figures. '.repeat(24);
    const source = [manuscript, ...secrets.slice(0, 4), '/Users/alice-home/Film Notes/photo.jpg',
      String.raw`C:\Users\alice-home\Documents\script.txt`, JSON.stringify({ password: secrets[5] }),
      `https://host.invalid/assets/photo?signature=${secrets[6]}`, `data:image/jpeg;base64,${secrets[7]}`,
      'Finished tool step 2.'].join('\n');
    const safe = redactKernel(source);
    for (const secret of secrets) expect(safe).not.toContain(secret);
    expect(safe).toContain(manuscript);
    expect(safe).toContain('Finished tool step 2.');
    expect(redactKernel(safe)).toBe(safe);
  });

  it.each(['/Users/alice/photo.png', '/home/alice/photo.png', String.raw`C:\Users\Alice Smith\image.png`])(
    'replaces the user directory and filename in %s with ~', raw => {
      expect(redactKernel(`read "${raw}" please`)).toBe('read "~" please');
    });

  it('keeps credentials private if a known secret itself destroys URL recognition', () => {
    const value = 'connect https://private-user:private-pass@host.example/v1?token=private-query';
    expect(redactKernel(value, { secrets: ['https'], urls: 'local' })).toBe('<redacted>');
  });

  it.each(Array.from('，。；、！？）」』】'))('preserves Chinese punctuation %s after unquoted credentials', punctuation => {
    const url = 'https://example.com/ref.png?key=abc123';
    expect(redactKernel(`参考图 ${url}${punctuation}慢推。`)).toBe(`参考图 <url>${punctuation}慢推。`);
    expect(redactKernel(`${url}${punctuation}慢推。`, { urls: 'local' })).toBe(`https://example.com/ref.png?key=<redacted>${punctuation}慢推。`);
    expect(redactKernel(`token: 夜景${punctuation}慢推。`)).toBe(`token: <redacted>${punctuation}慢推。`);
  });

  it('still redacts API keys, authorization and signed supplier URLs', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'payload', 'signature'].join('.');
    const signed = 'https://supplier.example/render?X-Amz-Signature=abc123';
    expect(redactKernel(`${secrets[0]}，Bearer ${jwt}。 ${jwt}；${signed}！`))
      .toBe('<redacted>，<redacted>。 <redacted>；<url>！');
  });

  it('preserves proxy URLs followed immediately by opening Chinese brackets', () => {
    const message = '网络请求失败：无法连接到该地址。（当前代理：http://127.0.0.1:7890（来源：应用内设置））';
    expect(redactKernel(message, { urls: 'local' })).toBe(message);
  });

  it('scrubs quoted secrets without corrupting serialized tool arguments', () => {
    const json = JSON.stringify({ password: 'quote "and space"', text: 'trim the intro' });
    expect(JSON.parse(redactKernel(json))).toEqual({ password: '<redacted>', text: 'trim the intro' });
    const nested = JSON.stringify({ body: json });
    expect(JSON.parse(JSON.parse(redactKernel(nested)).body)).toEqual({ password: '<redacted>', text: 'trim the intro' });
    expect(redactKernel('NOMI_API_KEY="secret value"')).toBe('NOMI_API_KEY="<redacted>"');
  });
});

describe('encoded failure-reason params (NOMI_ERR::code?…::)', () => {
  const key = ['sk', 'fake1234567890abcdef'].join('-');
  const words = `upload failed /Users/alice/Movies/clip.mp4 https://cdn.example.com/a.mp4?X-Amz-Signature=deadbeef ${key}`;
  const leaks = ['alice', 'deadbeef', key];
  const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

  it('scrubs inside the encoded segment with the same rules and keeps the code', () => {
    const safe = redactKernel(tagNomiError('custom-script-failed', words, { subject: words }), { urls: 'origin', pathMask: '<path>' });
    for (const leak of leaks) expect(decoded(safe)).not.toContain(leak);
    expect(safe).toContain('NOMI_ERR::custom-script-failed?');
    expect(nomiErrorParams(safe).subject).toBe('upload failed <path> https://cdn.example.com/<path> <redacted>');
  });

  it('keeps ordinary params byte for byte, even inside serialized JSON', () => {
    const message = tagNomiError('reference-limit-exceeded', '最多 3 张', { subject: 'Seedance 2.0 参考版（很长的模型名，超过四十个字符）', max: '3', count: '5' });
    expect(redactKernel(message)).toBe(message);
    expect(redactKernel(JSON.stringify({ errorMessage: message }))).toBe(JSON.stringify({ errorMessage: message }));
  });

  it('drops a segment cut off by a length limit instead of passing it through', () => {
    const cut = tagNomiError('custom-script-failed', words, { subject: words }).slice(0, 150);
    const safe = redactKernel(cut);
    for (const leak of leaks) expect(decoded(safe)).not.toContain(leak);
    expect(safe).toBe('NOMI_ERR::custom-script-failed?<redacted>');
  });
});
