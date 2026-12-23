import { Languages, Moon, Sun } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { Button } from './ui/button'
export function Brand() {
  return (
    <div className="row gap-2.5">
      <img src="/favicon.svg" width="31" height="31" alt="" />
      <span className="text-[23px] font-semibold tracking-[-0.045em]">Pulse</span>
    </div>
  )
}
export function Preferences() {
  const { theme, t, toggleTheme, toggleLanguage } = useI18n()
  return (
    <div className="row gap-1 text-muted-foreground">
      <Button
        variant="ghost"
        size="sm"
        onClick={toggleLanguage}
        aria-label={t('切换为英文', 'Switch to Chinese')}
      >
        <Languages />
        {t('EN', '中文')}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={toggleTheme}
        aria-label={theme === 'light' ? t('深色模式', 'Dark mode') : t('浅色模式', 'Light mode')}
      >
        {theme === 'light' ? <Moon /> : <Sun />}
      </Button>
    </div>
  )
}
