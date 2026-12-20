import { expect, it } from 'vitest'
import { enApimartVerification, zhApimartVerification } from './apimartVerification'
import { enSettings, zhSettings } from './settings'

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []
}

it.each([zhSettings, enSettings, zhApimartVerification, enApimartVerification])('describes local secure storage without platform names (%#)', copy => {
  const values = strings(copy)
  expect(values.some(text => /本机安全存储|local secure storage/i.test(text))).toBe(true)
  expect(values.filter(text => /钥匙串|keychain/i.test(text))).toEqual([])
})
