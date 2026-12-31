// README 里会变的数和原话，都从它们自己的主人那里读，不在这里手填：
//   片子有几镜、多长、说了哪几句话   electron/shared/firstFilm.ts（随软件带的那条护手霜片子）
//   视频单价和核对日期               electron/catalog/priceSnapshot.json
//   美元折人民币                     src/workbench/generationCanvas/spend/sendCostFormat.ts
//   去哪开 APIMart 的账户            electron/shared/vendorDomains.ts（和软件里「打开官网」是同一个地址）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import snapshot from '../../electron/catalog/priceSnapshot.json' with { type: 'json' }
import { APIMART_TOP_UP_URL } from '../../electron/shared/vendorDomains.ts'
import { FIRST_FILM_CONVERSATION, FIRST_FILM_FRAMES, FIRST_FILM_OPENING_LINES, FIRST_FILM_SHOTS } from '../../electron/shared/firstFilm.ts'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const FRAMES_PER_SECOND = 30

// 护手霜这条是怎么出的：三段画面用 Seedance 2.0 mini，480p，每段 5 秒；产品图那一张，供应商当时扣了 0.053444 美元。
// 跟助手聊的那五句，软件自己按标价记的是 1.504822 美元（每句一行，含中间自动整理对话那一次；供应商没回实扣数）。
// 换了随包的画面，模型、清晰度、秒数、这张图的价或聊天花的钱不一样，就改这几个值。
const RECIPE = { model: 'seedance-2.0-mini', tier: '480p', higherTier: '720p', seconds: 5, productPhotoUsd: 0.053444, messages: 5, chatModel: 'Gemini 4 Neon', chatUsd: 1.504822 }

function yuanPerDollar() {
  const file = 'src/workbench/generationCanvas/spend/sendCostFormat.ts'
  const rate = Number(/export const BUILTIN_USD_TO_CNY_RATE = ([\d.]+)/.exec(fs.readFileSync(path.join(root, file), 'utf8'))?.[1])
  if (!(rate > 0)) throw new Error(`${file} 里读不到 BUILTIN_USD_TO_CNY_RATE`)
  return rate
}

function handCreamFacts() {
  const { asOf, models } = snapshot.vendors.apimart
  const rates = models[RECIPE.model]?.unitRates ?? {}
  const shots = FIRST_FILM_SHOTS.length
  const total = (tier) => {
    if (!(rates[tier] > 0)) throw new Error(`priceSnapshot.json 里没有 ${RECIPE.model} 的 ${tier} 单价`)
    return RECIPE.productPhotoUsd + shots * RECIPE.seconds * rates[tier]
  }
  const usd = total(RECIPE.tier)
  const messages = FIRST_FILM_OPENING_LINES.length + FIRST_FILM_CONVERSATION.filter((turn) => turn.role === 'user').length
  if (messages !== RECIPE.messages) throw new Error(`护手霜那条现在是 ${messages} 句话做出来的，README 九种语言里写的是 ${RECIPE.messages} 句，一起改`)
  return Object.freeze({
    opening: { zh: FIRST_FILM_OPENING_LINES.map((line) => line['zh-CN']), en: FIRST_FILM_OPENING_LINES.map((line) => line.en) },
    filmSeconds: Math.round(FIRST_FILM_FRAMES / FRAMES_PER_SECOND),
    shots,
    seconds: RECIPE.seconds,
    tier: RECIPE.tier,
    higherTier: RECIPE.higherTier,
    asOf: (locale) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(asOf)),
    rate: `$${Number(rates[RECIPE.tier].toPrecision(4))}`,
    photo: `$${RECIPE.productPhotoUsd.toFixed(3)}`,
    film: `$${(usd - RECIPE.productPhotoUsd).toFixed(3)}`,
    chatModel: RECIPE.chatModel,
    chat: `$${RECIPE.chatUsd.toFixed(2)}`,
    chatCny: (RECIPE.chatUsd * yuanPerDollar()).toFixed(0),
    signup: APIMART_TOP_UP_URL,
    roughUsd: `$${usd.toFixed(2)}`,
    roughCny: (usd * yuanPerDollar()).toFixed(1),
    higherUsd: `$${total(RECIPE.higherTier).toFixed(2)}`,
  })
}

export const facts = handCreamFacts()
