// Картинки помощника: рисует и правит модель OpenAI через Vercel AI Gateway.
//
// Отдельного ключа не нужно: Vercel сам подписывает запрос функции (OIDC), а
// деньги списывает со счёта Gateway. AI_GATEWAY_API_KEY нужен, только если
// подпись в проекте выключена.

const GATEWAY = 'https://ai-gateway.vercel.sh/v1/images'
// Новую картинку рисует быстрая модель, готовую аккуратнее правит вторая. Цена одна.
const MODEL = { draw: 'openai/gpt-image-2.6-flare', edit: 'openai/gpt-image-2.6-sunburst' }
const PRICE = { input: 5, output: 30 } // $ за миллион токенов
const USUAL = 0.045                    // если расход в ответе не назван
const TIMEOUT = 170_000

// Стороны кратны 16. Второй размер — запасной, его знают все модели.
export const SHAPES = {
  story: ['1008x1792', '1024x1536'],
  feed: ['1024x1280', '1024x1536'],
  square: ['1024x1024', '1024x1024'],
  wide: ['1536x864', '1536x1024'],
}

const fail = (message, say) => Object.assign(new Error(message), { say })

function explain(status, detail) {
  if (/moderation|safety|content.?policy/i.test(detail)) return 'Такую картинку нейросеть рисовать отказалась: сработали её правила безопасности. Предложи другой сюжет.'
  // Счёт ещё не открыт: Vercel даёт бесплатные деньги только после привязки карты.
  if (/customer_verification|add a credit card/i.test(detail)) return 'Картинки ещё не включены: владельцу нужно один раз привязать карту в Vercel, раздел AI Gateway.'
  if (status === 402 || /credit|insufficient|billing|payment|quota/i.test(detail)) return 'На счёте картинок в Vercel (AI Gateway) закончились деньги, пополнить его может владелец.'
  if (status === 401 || status === 403) return 'Картинки пока не подключены: владельцу нужно включить AI Gateway в Vercel.'
  if (status === 429) return 'Сейчас слишком много картинок сразу, попробовать можно через минуту.'
  return 'Нейросеть для картинок не ответила. Можно попробовать ещё раз.'
}

/**
 * @param key      ключ или подпись Vercel
 * @param sources  картинки, которые правим или берём за основу: { media_type, data }
 * @returns { media_type, data, cost }; ошибка с полем say — текст для помощника
 */
export async function drawImage({ key, prompt, shape, sources = [], signal }) {
  if (!key) throw fail('no gateway key', explain(401, ''))
  const [size, spare] = SHAPES[shape] || SHAPES.feed
  const edit = sources.length > 0
  const base = {
    model: edit ? MODEL.edit : MODEL.draw, prompt,
    ...(edit && { images: sources.map(s => ({ image_url: `data:${s.media_type};base64,${s.data}` })) }),
  }
  const light = { quality: 'medium', output_format: 'jpeg', output_compression: 86 }
  // Не подошёл размер или параметр — пробуем проще: за отказ денег не берут.
  const tries = [{ ...base, size, ...light }, { ...base, size: spare, ...light }, base]
  const stop = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])])

  for (let i = 0; i < tries.length; i++) {
    const r = await fetch(`${GATEWAY}/${edit ? 'edits' : 'generations'}`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(tries[i]), signal: stop,
    }).catch(e => { throw fail('gateway: ' + e.name, e.name === 'TimeoutError' ? 'Картинка рисовалась слишком долго и не успела. Можно попробовать ещё раз.' : explain(0, '')) })
    if (!r.ok) {
      const detail = (await r.text().catch(() => '')).slice(0, 400)
      console.error('assistant image', r.status, detail)
      const say = explain(r.status, detail)
      if (r.status === 400 && i < tries.length - 1 && !/правила безопасности|закончились деньги/.test(say)) continue
      throw fail('gateway ' + r.status, say)
    }
    const body = await r.json().catch(() => null)
    const data = body?.data?.[0]?.b64_json
    if (!data) throw fail('gateway: empty', explain(0, ''))
    const u = body.usage
    const cost = u?.output_tokens ? ((u.input_tokens || 0) * PRICE.input + u.output_tokens * PRICE.output) / 1e6 : USUAL
    return { media_type: kindOf(data), data, cost }
  }
}

// Формат смотрим по самому файлу: просьбу о jpeg могли и не выполнить.
const kindOf = b64 => (b64.startsWith('/9j/') ? 'image/jpeg' : b64.startsWith('UklGR') ? 'image/webp' : 'image/png')
