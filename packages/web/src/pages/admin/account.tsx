import { useState } from 'react'
import { Languages, LoaderCircle, LockKeyhole, Moon, Sun } from 'lucide-react'
import { Failure, Field } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { ApiError, invalidate, request, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { RoleBadge, Success, useSubmission } from './common'

function ChangePassword() {
  const { t } = useI18n()
  const action = useSubmission()
  const [saved, setSaved] = useState(false)
  return (
    <form
      className="panel inset stack gap-5"
      onChange={() => setSaved(false)}
      onSubmit={action.submit(async (fields, form) => {
        setSaved(false)
        const password = fields.get('password')
        if (password !== fields.get('repeat'))
          throw new ApiError(400, t('两次输入的新密码不一致', 'New passwords do not match'))
        await request('/password', 'PUT', { current: fields.get('current'), password })
        form.reset()
        setSaved(true)
        await invalidate('/session', '/tokens', '/audit')
      })}
    >
      <div>
        <h2 className="title row">
          <LockKeyhole size={17} />
          {t('修改密码', 'Change password')}
        </h2>
        <p className="subtle mt-1.5">
          {t(
            '修改后，其他会话会退出登录，你的全部 API 令牌将失效。',
            'Changing your password signs out other sessions and revokes all your API tokens.',
          )}
        </p>
      </div>
      <fieldset disabled={action.pending} className="stack">
        <Field label={t('当前密码', 'Current password')}>
          <Input
            name="current"
            type="password"
            autoComplete="current-password"
            required
            maxLength={256}
          />
        </Field>
        <Field
          label={t('新密码', 'New password')}
          hint={t('请使用 12 至 256 个字符。', 'Use 12 to 256 characters.')}
        >
          <Input
            name="password"
            type="password"
            required
            autoComplete="new-password"
            minLength={12}
            maxLength={256}
          />
        </Field>
        <Field label={t('确认新密码', 'Confirm new password')}>
          <Input
            name="repeat"
            type="password"
            required
            autoComplete="new-password"
            minLength={12}
            maxLength={256}
          />
        </Field>
      </fieldset>
      <Failure error={action.error} />
      {saved && (
        <Success>
          {t(
            '密码已更新，所有旧令牌已吊销。',
            'Password updated. All previous tokens have been revoked.',
          )}
        </Success>
      )}
      <div className="flex justify-end border-t pt-4">
        <Button type="submit" disabled={action.pending}>
          {action.pending && <LoaderCircle className="animate-spin" />}
          {t('更新密码', 'Update password')}
        </Button>
      </div>
    </form>
  )
}

export function Account() {
  const user = useUser()
  const { t, lang, theme, toggleLanguage, toggleTheme } = useI18n()
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      <section className="panel inset stack gap-5">
        <div className="row gap-3 border-b pb-5">
          <div className="grid size-11 shrink-0 place-items-center rounded-full bg-tint text-lg font-semibold text-[var(--chart)]">
            {Array.from(user.username)[0].toUpperCase()}
          </div>
          <div className="min-w-0">
            <h2 className="title mb-1 [overflow-wrap:anywhere]">{user.username}</h2>
            <RoleBadge role={user.role} />
          </div>
        </div>
        <div>
          <h2 className="title">{t('显示偏好', 'Display preferences')}</h2>
          <p className="subtle mt-1">
            {t(
              '更改立即生效，并保存在当前浏览器。',
              'Changes apply immediately and are saved in this browser.',
            )}
          </p>
        </div>
        <div className="spread">
          <span className="row">
            <Languages size={16} />
            {t('界面语言', 'Language')}
          </span>
          <div className="segmented" role="group" aria-label={t('界面语言', 'Language')}>
            <button
              aria-pressed={lang === 'zh'}
              onClick={() => {
                if (lang !== 'zh') toggleLanguage()
              }}
            >
              简体中文
            </button>
            <button
              aria-pressed={lang === 'en'}
              onClick={() => {
                if (lang !== 'en') toggleLanguage()
              }}
            >
              English
            </button>
          </div>
        </div>
        <div className="spread">
          <span className="row">
            {theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
            {t('外观', 'Appearance')}
          </span>
          <div className="segmented" role="group" aria-label={t('外观', 'Appearance')}>
            <button
              aria-pressed={theme === 'light'}
              onClick={() => {
                if (theme !== 'light') toggleTheme()
              }}
            >
              <Sun size={14} />
              {t('浅色', 'Light')}
            </button>
            <button
              aria-pressed={theme === 'dark'}
              onClick={() => {
                if (theme !== 'dark') toggleTheme()
              }}
            >
              <Moon size={14} />
              {t('深色', 'Dark')}
            </button>
          </div>
        </div>
      </section>
      <ChangePassword />
    </div>
  )
}
