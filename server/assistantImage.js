// Картинки помощника: рисует и правит модель Flux через Vercel AI Gateway.
//
// Отдельного ключа не нужно: Vercel сам подписывает запрос функции (OIDC), а
// деньги списывает со счёта Gateway. AI_GATEWAY_API_KEY нужен, только если
// подпись в проекте выключена.
//
// Модель выбрана из тех, что входят в бесплатные 5 $ в месяц. Модели OpenAI и
// Google туда не входят: для них надо пополнять счёт.

const GATEWAY = 'https://ai-gateway.vercel.sh/v1/images'
const MODEL = 'bfl/flux-2-pro'
const EDITOR = 'bfl/flux-kontext-pro' // правит, если первая не взялась
const COST = 0.045                    // $ за картинку, проверено 25.12.2026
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
    model: MODEL, prompt,
    ...(edit && { images: sources.map(s => ({ image_url: `data:${s.media_type};base64,${s.data}` })) }),
  }
  // Не подошёл размер или параметр — пробуем проще: за отказ денег не берут.
  const tries = [{ ...base, size, output_format: 'jpeg' }, { ...base, size }, { ...base, size: spare }, edit ? { ...base, model: EDITOR } : base]
  const stop = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])])

  for (let i = 0; i < tries.length; i++) {
    const r = await fetch(`${GATEWAY}/${edit ? 'edits' : 'generations'}`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(tries[i]), signal: stop,
    }).catch(e => { throw fail('gateway: ' + e.name, e.name === 'TimeoutError' ? 'Картинка рисовалась слишком долго и не успела. Можно попробовать ещё раз.' : explain(0, '')) })
    if (!r.ok) {
      const detail = (await r.text().catch(() => '')).slice(0, 400)
      console.error('assistant image', r.status, detail)
      const say = explain(r.status, detail)
      const simpler = [400, 404, 422].includes(r.status) && !/правила безопасности|закончились деньги/.test(say)
      if (simpler && i < tries.length - 1) continue
      throw fail('gateway ' + r.status, say)
    }
    const body = await r.json().catch(() => null)
    const data = body?.data?.[0]?.b64_json
    if (!data) throw fail('gateway: empty', explain(0, ''))
    const media_type = kindOf(data)
    console.log('assistant image:', tries[i].model, edit ? 'edit' : 'draw', 'try', i + 1, media_type, Math.round(data.length * 0.75 / 1024) + ' KB')
    return { media_type, data, cost: COST }
  }
}

// Формат смотрим по самому файлу: просьбу о jpeg могли и не выполнить.
const kindOf = b64 => (b64.startsWith('/9j/') ? 'image/jpeg' : b64.startsWith('UklGR') ? 'image/webp' : 'image/png')
