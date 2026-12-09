import { APIMART_TEXT_MODELS } from '../../../../electron/catalog/apimartTexts'

function sampleModel(key: string) {
  const row = APIMART_TEXT_MODELS.find(model => model.modelKey === key)
  if (!row) throw new Error(`catalog-liveness sample missing: ${key}`)
  return row
}

export const listingSample = {
  listed: sampleModel('deepseek-v4-pro'),
  unlisted: sampleModel('deepseek-v4.1-flash'),
  others: [sampleModel('gemini-3.8-flash'), sampleModel('MiniMax-H3-Context-IR')],
}
