import { redactKernel } from '../shared/redaction/redactKernel';

export function redactAdapterSecrets(value: string, maxLength = 2_000): string {
  return redactKernel(value, { urls: 'local', mask: '[REDACTED]' }).slice(0, maxLength);
}

export function sanitizedAdapterJson(value: unknown): string {
  return redactAdapterSecrets(JSON.stringify(value, null, 2), 64_000);
}
