import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react'
import type { Session } from '@pulse/types'
import { Brand, Preferences } from '../components/brand'
import { NetworkArt } from '../components/network-art'
import { Field, Failure, IconButton } from '../components/common'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { client, request } from '../lib/api'
import { useI18n } from '../lib/i18n'

export function Access({ session }: { session: Session }) {
  const { t } = useI18n()
  const { setup, requiresSetupCode } = session
  const [show, setShow] = useState(false)
  const submit = useMutation({
    mutationFn: (data: Record<string, FormDataEntryValue>) =>
      request(setup ? '/setup' : '/login', 'POST', data),
    onSuccess: async () => {
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== '/session' })
      await client.invalidateQueries({ queryKey: ['/session'] })
    },
  })
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    submit.mutate(fields)
  }
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <section className="flex flex-col px-6 py-6 sm:px-11 sm:py-9">
        <div className="spread">
          <Brand />
          <Preferences />
        </div>
        <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-12">
          <h1 className="text-[30px] leading-tight font-semibold tracking-tight">
            {setup
              ? t('创建管理员账户', 'Create an admin account')
              : t('登录 Pulse', 'Sign in to Pulse')}
          </h1>
          <form onSubmit={send} className="mt-8 grid gap-5">
            <Field label={t('用户名', 'Username')}>
              <Input
                className="h-11"
                placeholder={setup ? 'admin' : undefined}
                autoComplete="username"
                required
                minLength={2}
                maxLength={64}
                name="username"
                autoFocus
              />
            </Field>
            <div className="grid gap-1.5">
              <label className="text-[13px] font-medium" htmlFor="password">
                {t('密码', 'Password')}
              </label>
              <div className="relative">
                <Input
                  type={show ? 'text' : 'password'}
                  id="password"
                  aria-describedby={setup ? 'password-hint' : undefined}
                  name="password"
                  required
                  autoComplete={setup ? 'new-password' : 'current-password'}
                  minLength={setup ? 12 : 1}
                  maxLength={256}
                  className="h-11 pr-11"
                />
                <IconButton
                  label={show ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
                  className="absolute top-1.5 right-1.5 text-muted-foreground"
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </IconButton>
              </div>
              {setup && (
                <span id="password-hint" className="subtle text-xs">
                  {t('请使用至少 12 个字符', 'Use at least 12 characters')}
                </span>
              )}
            </div>
            {setup && requiresSetupCode && (
              <Field label={t('初始化代码', 'Setup code')}>
                <Input name="code" required type="password" autoComplete="off" />
              </Field>
            )}
            <Failure error={submit.error} />
            <Button
              type="submit"
              disabled={submit.isPending}
              className="mt-1 h-11 rounded-lg text-[15px] shadow-xs"
            >
              {setup ? t('创建账户', 'Create account') : t('登录', 'Sign in')}
              {submit.isPending ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
            </Button>
          </form>
        </div>
      </section>
      <aside className="art-field hidden place-items-center border-l lg:grid">
        <div className="w-full max-w-[680px] px-6">
          <NetworkArt />
        </div>
      </aside>
    </div>
  )
}
