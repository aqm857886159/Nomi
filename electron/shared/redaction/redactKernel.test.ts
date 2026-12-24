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

  it.each(['ApiKey demo-api-value', 'CustomScheme xyz123', 'Token letters', 'Vendor-v2 id:secret', 'Key foo&bar'])(
    'masks the complete Authorization value for %s', value => {
      expect(redactKernel(`HTTP 401 Authorization: ${value}\nexit code 1`))
        .toBe('HTTP 401 Authorization: <redacted>\nexit code 1');
    });

  it.each(['Bearer', 'Basic'])(
    'recognizes a standalone %s credential', scheme => {
      expect(redactKernel(`${scheme} demo-api-value`)).toBe('<redacted>');
    });

  it.each([
    ['API Key: demo987', 'API Key: <redacted>'],
    ['{"API Key":"demo987"}', '{"API Key":"<redacted>"}'],
    ['Authorization=Bearer -demo987', 'Authorization=<redacted>'],
    ['Authorization=abc;exit 1', 'Authorization=<redacted>;exit 1'],
    ['Authorization=abc&&exit 1', 'Authorization=<redacted>&&exit 1'],
    ['Authorization=abc\\;demo987|exit 1', 'Authorization=<redacted>|exit 1'],
    ['Authorization="abc;demo987";exit 1', 'Authorization=<redacted>;exit 1'],
    ['Authorization: abc;demo987\nexit 1', 'Authorization: <redacted>\nexit 1'],
    ['Authorization=Custom --token -demo987', 'Authorization=<redacted>'],
    ['Authorization=Custom -demo987, extra="value"\nexit 1', 'Authorization=<redacted>\nexit 1'],
    ["-H 'Authorization=Bearer -demo987' -v", "-H 'Authorization=<redacted>' -v"],
    ['token=-demo987 password:--demo987', 'token=<redacted> password:<redacted>'],
    ['token=Bearer -demo987 auth_token:Basic --demo987', 'token=<redacted> auth_token:<redacted>'],
    ['token=Bearer "x demo987";exit 1', 'token=<redacted>;exit 1'],
    ["--token Basic 'x demo987' -v", '--token <redacted> -v'],
    ['run --token abc;PASSWORD="demo987"', 'run --token <redacted>;PASSWORD="<redacted>"'],
    ['curl https://x.test/?token=a;PASSWORD="demo987"', 'curl <url>;PASSWORD="<redacted>"'],
    ['PASSWORD=]demo987', 'PASSWORD=<redacted>'],
    ['PASSWORD=a]demo987', 'PASSWORD=<redacted>'],
    ['PASSWORD=a)demo987', 'PASSWORD=<redacted>'],
    ['PASSWORD=}demo987;exit 1', 'PASSWORD=<redacted>;exit 1'],
    ['--password a}demo987', '--password <redacted>'],
    ['run --password a]demo987', 'run --password <redacted>'],
    ['run --password a)demo987', 'run --password <redacted>'],
    ['--token Bearer -demo987', '--token <redacted>'],
    ['--token Bearer "x"demo987', '--token <redacted>'],
    ['--token "x"demo987', '--token <redacted>'],
    [`--token "x"'demo987'`, '--token <redacted>'],
    [`--token "x"'"'"'demo987'"'"''`, '--token <redacted>'],
    [String.raw`--token 'demo'\''tail987'`, '--token <redacted>'],
    [`PASSWORD=x'demo 987'"tail";exit 1`, 'PASSWORD=<redacted>;exit 1'],
    ['run --token Bearer abc;exit 1', 'run --token <redacted>;exit 1'],
    ['run --token abc\\;def&&exit 1', 'run --token <redacted>&&exit 1'],
    ['(token=abc);[--token def]|exit 1', '(token=<redacted>);[--token <redacted>]|exit 1'],
    ['WARN {"x":1\n{"stderr":"--token \\"x demo987\\""}', 'WARN {"x":1\n{"stderr":"--token \\"<redacted>\\""}'],
    ['WARN {"x":1\n{"stderr":"--token \\"x demo987\\""}}', 'WARN {"x":1\n{"stderr":"--token \\"<redacted>\\""}}'],
    ['WARN {"bad":"oops {"stderr":"--token \\"x demo987\\""}', 'WARN {"bad":"oops {"stderr":"--token \\"<redacted>\\""}'],
    ['Authorization: Token token="demo987"', 'Authorization: <redacted>'],
    ['WARN {"stderr":"Authorization: Token token=\\"demo987\\""}', 'WARN {"stderr":"Authorization: <redacted>"}'],
    ['WARN {"stderr":"run --api-key demo987\\nexit code 1"}', 'WARN {"stderr":"run --api-key <redacted>\\nexit code 1"}'],
    ['--refresh-token demo987 --verbose', '--refresh-token <redacted> --verbose'],
    ['--token demo\\ tail987 --verbose --dry-run', '--token <redacted> --verbose --dry-run'],
    ['--token "demo987', '--token <redacted>'],
    ['--token "demo987\r\nexit code 1', '--token <redacted>\r\nexit code 1'],
    ["password='demo987\nexit code 1", 'password=<redacted>\nexit code 1'],
    ['--token "x"\'demo987\nexit code 1', '--token <redacted>\nexit code 1'],
    ['auth_token=demo\\ tail987 --verbose', 'auth_token=<redacted> --verbose'],
    ['--token "demo\\" tail987" -v', '--token "<redacted>" -v'],
    ['--token = "demo987" --verbose', '--token = "<redacted>" --verbose'],
    ['--authorization Basic demo987 -v', '--authorization <redacted> -v'],
    ['authorization=Bearer demo987', 'authorization=<redacted>'],
    ['--token Basic --verbose', '--token <redacted>'],
    ['--token Basic -demo987 --verbose', '--token <redacted> --verbose'],
    ['--token Bearer\nexit code 1', '--token <redacted>\nexit code 1'],
    ['token=Basic\r\nexit code 1', 'token=<redacted>\r\nexit code 1'],
    ['"run --token demo987\\nexit code 1"', '"run --token <redacted>\\nexit code 1"'],
    ['-H "Authorization: Token token=\\"demo987\\"" -v', '-H "Authorization: <redacted>" -v'],
    ["-H 'Authorization: ApiKey demo987' -v", "-H 'Authorization: <redacted>' -v"],
    ['Authorization: Custom a=b, c="demo987"\rexit code 1', 'Authorization: <redacted>\rexit code 1'],
    ['[WARN] [{"credentials":{"a":1}},{"msg":"}]\\" --token demo987"}] ok {"pwd":123}',
      '[WARN] [{"credentials":"<redacted>"},{"msg":"}]\\" --token <redacted>"}] ok {"pwd":"<redacted>"}'],
    ['WARN { "token":"demo987", "token":"<redacted>", "id":9007199254740993 }',
      'WARN { "token":"<redacted>", "token":"<redacted>", "id":9007199254740993 }'],
    ['WARN [unclosed\nINFO {"stderr":"--token demo987\\nexit code 1"}',
      'WARN [unclosed\nINFO {"stderr":"--token <redacted>\\nexit code 1"}'],
  ])('masks only the credential in %s and stays idempotent', (raw, expected) => {
    const safe = redactKernel(raw);
    expect(safe).toBe(expected);
    expect(redactKernel(safe)).toBe(safe);
  });

  it('keeps the slash before the origin path marker across passes', () => {
    const safe = redactKernel('https://x.test/a/b', { urls: 'origin' });
    expect(safe).toBe('https://x.test/<path>');
    expect(redactKernel(safe, { urls: 'origin' })).toBe(safe);
    expect(redactKernel('https://user:demo987@x.test/<path>', { urls: 'origin' })).toBe(safe);
  });

  it.each([
    [{}, '<url>'],
    [{ urls: 'origin' }, 'https://x.test/<path>'],
    [{ urls: 'local' }, 'https://x.test/a/b?token=<redacted>'],
  ] as const)('preserves escaped JSON delimiters after a URL with %j', (options, expected) => {
    const wrap = (stderr: string) => JSON.stringify({ body: JSON.stringify({ stderr }) });
    const safe = redactKernel(wrap('https://x.test/a/b?token=demo987'), options);
    expect(safe).toBe(wrap(expected));
    expect(redactKernel(safe, options)).toBe(safe);
  });

  it('keeps shell assignments after local query values and applies the caller mask to whole words', () => {
    const options = { urls: 'local', mask: '[hidden]' } as const;
    const safe = redactKernel('curl https://x.test/?token=a;PASSWORD="demo987" --token "x"tail987', options);
    expect(safe).toBe('curl https://x.test/?token=[hidden];PASSWORD="[hidden]" --token [hidden]');
    expect(redactKernel(safe, options)).toBe(safe);
  });

  it.each([
    ['{', ''],
    ['{"x":1\n', ''],
    ['[', ''],
    ['[', ']'],
  ])('finds valid JSON inside 10,000 %s openers with %s closers', (opener, closer) => {
    const open = opener.repeat(10_000);
    const close = closer.repeat(10_000);
    const safe = redactKernel(open + '{"credentials":{"value":"demo987"}}' + close);
    expect(safe).toBe(open + '{"credentials":"<redacted>"}' + close);
    expect(redactKernel(safe)).toBe(safe);
  });

  it('keeps stderr intact through 15 layers of stringified JSON', () => {
    const wrap = (stderr: string) => {
      for (let i = 0; i < 15; i++) stderr = JSON.stringify({ stderr });
      return stderr;
    };
    const safe = redactKernel(wrap('--token "x demo987"\nexit code 1'));
    expect(safe).toBe(wrap('--token "<redacted>"\nexit code 1'));
    expect(redactKernel(safe)).toBe(safe);
  });

  it('scans 127 KiB of unpaired escaped quotes linearly without leaking or failing', () => {
    // Distinct odd runs of backslashes give every opening delimiter no matching partner.
    const input = Array.from({ length: 352 }, (_, i) => '--token ' + '\\'.repeat(2 * i + 1) + '"demo987')
      .join('\n').padEnd(127 * 1024, 'x');
    const safe = redactKernel(input);
    expect(safe).toBe(Array(352).fill('--token <redacted>').join('\n'));
    expect(redactKernel(safe)).toBe(safe);
  });

  it('scrubs space-separated CLI credentials and keeps the rest of the command', () => {
    const command = `run --api-key demo-flag-value --token "quoted-secret" --password 'two words' --dry-run`;
    const safe = `run --api-key <redacted> --token "<redacted>" --password '<redacted>' --dry-run`;
    expect(redactKernel(command)).toBe(safe);
    expect(redactKernel(safe)).toBe(safe);
    expect(JSON.parse(redactKernel(JSON.stringify({ command })))).toEqual({ command: safe });
  });

  it('preserves escaped header quotes, quoted arguments and newlines inside JSON', () => {
    const command = 'curl -H "Authorization: CustomScheme xyz123" --token "two words" --api-key abc,def\nexit code 1';
    const safe = 'curl -H "Authorization: <redacted>" --token "<redacted>" --api-key <redacted>\nexit code 1';
    const json = JSON.stringify({ command, Authorization: 'CustomScheme xyz123', password: 12345, status: 401 });
    expect(JSON.parse(redactKernel(json))).toEqual({
      command: safe, Authorization: '<redacted>', password: '<redacted>', status: 401,
    });
  });

  it('masks literal backslashes in raw and serialized credentials', () => {
    const command = 'run --password abc\\temp API_KEY=abc\\new';
    const safe = 'run --password <redacted> API_KEY=<redacted>';
    expect(redactKernel(command)).toBe(safe);
    expect(JSON.parse(redactKernel(JSON.stringify({ command })))).toEqual({ command: safe });
  });

  it('recognizes escaped separators in a nested diagnostic', () => {
    const stderr = 'Authorization:\tCustom xyz123\nrun --token\t"two words" --dry-run';
    const nested = JSON.stringify({ body: JSON.stringify({ stderr }) });
    expect(JSON.parse(JSON.parse(redactKernel(nested)).body).stderr)
      .toBe('Authorization:\t<redacted>\nrun --token\t"<redacted>" --dry-run');
  });

  it.each([
    'API Key', 'api secret', 'Client Secret', 'private key', 'access token', 'refresh token', 'auth token', 'Lease Handle',
    'api_key', 'APIKEY', 'api-secret', 'client-secret', 'private-key', 'access-token', 'refreshToken',
    'auth-token', 'token', 'secret', 'password', 'passwd', 'passphrase', 'pwd', 'authorization',
    'lease', 'lease-handle', 'lease_handle', 'credential', 'credentials',
  ])('masks %s consistently in JSON, assignments and flags', name => {
    const raw = `{"${name}":"abc"} ${name}=abc --${name} abc`;
    const safe = `{"${name}":"[hidden]"} ${name}=[hidden] --${name} [hidden]`;
    expect(redactKernel(raw, { mask: '[hidden]' })).toBe(safe);
    expect(redactKernel(safe, { mask: '[hidden]' })).toBe(safe);
  });

  it.each([
    'ordinary --verbose --dry-run',
    'run --token --dry-run --api-key  --verbose',
    'run --secret\nexit code 2',
    'run --token -v --password\t-S --secret  ',
    'Token expired\nexit code 1',
    '{"message":"Token expired","status":401}',
    'INFO { "items": [1, 2], "status": 9007199254740993 }\r\n',
    'INFO { "token": "\\u003credacted>" }\r\n',
    'Token demo-api-value',
    'ApiKey demo-api-value',
    'Api-Key demo-api-value',
    'Api_Key demo-api-value',
    'The token and key are missing. Check the API key or token before retrying.',
    'Token count and API-key usage appear here.',
    'The token / key is missing.',
  ])('keeps flags without values and ordinary prose intact: %s', text => {
    expect(redactKernel(text)).toBe(text);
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
