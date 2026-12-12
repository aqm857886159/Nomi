import { describe, expect, it } from 'vitest';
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

  it('scrubs quoted secrets without corrupting serialized tool arguments', () => {
    const json = JSON.stringify({ password: 'quote "and space"', text: 'trim the intro' });
    expect(JSON.parse(redactKernel(json))).toEqual({ password: '<redacted>', text: 'trim the intro' });
    const nested = JSON.stringify({ body: json });
    expect(JSON.parse(JSON.parse(redactKernel(nested)).body)).toEqual({ password: '<redacted>', text: 'trim the intro' });
    expect(redactKernel('NOMI_API_KEY="secret value"')).toBe('NOMI_API_KEY="<redacted>"');
  });
});
