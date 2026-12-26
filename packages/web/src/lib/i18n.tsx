import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import type { Localized, Role, Severity } from '@pulse/types'

export const roleLabels: Record<Role, Localized> = {
  viewer: { zh: '只读用户', en: 'Viewer' },
  operator: { zh: '运维人员', en: 'Operator' },
  admin: { zh: '管理员', en: 'Admin' },
}
export const severityLabels: Record<Severity, Localized> = {
  Critical: { zh: '严重', en: 'Critical' },
  Warning: { zh: '警告', en: 'Warning' },
  Info: { zh: '信息', en: 'Info' },
}

type Locale = keyof Localized
type Theme = 'light' | 'dark'
type Translator = (zh: string, en: string) => string
interface Preferences {
  lang: Locale
  theme: Theme
  t: Translator
  toggleLanguage: () => void
  toggleTheme: () => void
  time: (value: number | null | undefined, short?: boolean) => string
  duration: (ms: number) => string
}
const Context = createContext<Preferences>(null!)
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Locale>(() =>
    localStorage.getItem('pulse-locale') === 'en' ? 'en' : 'zh',
  )
  const [theme, setTheme] = useState<Theme>(
    () =>
      (localStorage.getItem('pulse-theme') ??
        (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) as Theme,
  )
  const t: Translator = (zh, en) => (lang === 'zh' ? zh : en)
  const locale = t('zh-CN', 'en-GB')
  useLayoutEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('pulse-locale', lang)
    localStorage.setItem('pulse-theme', theme)
  }, [lang, theme, locale])
  const time = (v?: number | null, short = false) =>
    v == null
      ? '—'
      : new Date(v).toLocaleString(
          locale,
          short
            ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
            : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' },
        )
  const duration = (ms: number) => {
    const s = Math.floor(Math.max(ms, 0) / 1000)
    return s < 60
      ? s + t(' 秒', 's')
      : s < 3600
        ? Math.floor(s / 60) + t(' 分 ', 'm ') + (s % 60) + t(' 秒', 's')
        : Math.floor(s / 3600) + t(' 小时 ', 'h ') + (Math.floor(s / 60) % 60) + t(' 分', 'm')
  }
  return (
    <Context.Provider
      value={{
        lang,
        theme,
        t,
        time,
        duration,
        toggleLanguage: () => setLang(lang === 'zh' ? 'en' : 'zh'),
        toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
      }}
    >
      {children}
    </Context.Provider>
  )
}
export const useI18n = () => useContext(Context)
