import { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'

// Настройка темы и то, что реально нарисовано, — разные вещи: при 'system'
// выбор пользователя не меняется, а картинка меняется вслед за телефоном.
const KEY = 'agency-theme'          // 'light' | 'dark' | 'burgundy' | 'system'
const LEGACY_KEY = 'press-theme'    // старый ключ: только 'light' | 'dark'

// «Бургунди» есть на телефоне, на входе и в кабинете клиента (атрибут data-skin).
// Стили компьютера знают две темы, для них она тёмная.
const SETTINGS = ['light', 'dark', 'burgundy', 'system']

// Полоса с часами продолжает верх экрана. На компьютере приложение чёрное.
const TOP = { light: '#F7D9C6', dark: '#4A2716', burgundy: '#4C101C' }

const ThemeCtx = createContext({
  theme: 'dark', skin: 'dark', setting: 'system', setSetting: () => {}, toggle: () => {},
})

function readSetting() {
  const saved = localStorage.getItem(KEY)
  if (SETTINGS.includes(saved)) return saved
  // Перенос старого выбора: человек уже щёлкал тумблер, не сбрасываем его.
  const legacy = localStorage.getItem(LEGACY_KEY)
  return legacy === 'light' || legacy === 'dark' ? legacy : 'system'
}

const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

export function ThemeProvider({ children }) {
  const [setting, setSettingState] = useState(readSetting)
  const [system, setSystem] = useState(systemTheme)

  const skin = setting === 'system' ? system : setting
  const theme = skin === 'burgundy' ? 'dark' : skin

  // Подписка на системную тему нужна и при setting !== 'system': человек может
  // переключиться на 'system' позже, и к этому моменту значение уже актуально.
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const onChange = e => setSystem(e.matches ? 'dark' : 'light')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // До отрисовки кадра: главная раскрывает новую тему кругом (HomeThemes.jsx), и
  // к началу движения цвета уже должны быть новыми.
  useLayoutEffect(() => { document.documentElement.setAttribute('data-skin', skin); applyMeta(skin) }, [skin])

  useLayoutEffect(() => {
    const root = document.documentElement
    const first = !root.getAttribute('data-theme')

    // При первой отрисовке фейд не нужен — фейдить не с чего. При раскрытии
    // кругом тоже: движение там своё.
    if (!first && !root.classList.contains('nh-reveal')) {
      root.classList.add('g-theme-anim')
      const t = setTimeout(() => root.classList.remove('g-theme-anim'), 240)
      root.setAttribute('data-theme', theme)
      return () => clearTimeout(t)
    }

    root.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => { localStorage.setItem(KEY, setting) }, [setting])

  const setSetting = useCallback(v => setSettingState(v), [])

  // Тумблер в шапке — всегда явный выбор: из 'system' он выходит в ту тему,
  // которая противоположна текущей картинке.
  const toggle = useCallback(() => {
    setSettingState(() => (theme === 'dark' ? 'light' : 'dark'))
  }, [theme])

  const value = useMemo(
    () => ({ theme, skin, setting, setSetting, toggle }),
    [theme, skin, setting, setSetting, toggle],
  )

  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>
}

function applyMeta(skin) {
  let meta = document.querySelector('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = window.matchMedia('(max-width: 768px)').matches ? TOP[skin] : '#070707'
  // Статус-бар iOS в standalone: на светлой теме нужен тёмный контент.
  const bar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
  if (bar) bar.content = skin === 'light' ? 'default' : 'black-translucent'
}

export const useTheme = () => useContext(ThemeCtx)
