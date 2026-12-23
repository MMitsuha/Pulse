import { useId, useRef, useState, useLayoutEffect } from 'react'
import { Link2, Unlink2 } from 'lucide-react'
import { statusSlugMaxLength, type StatusPage, type StatusPageInput } from '@pulse/types'
import { Field } from '../../components/common'
import { Input } from '../../components/ui/input'
import { useI18n } from '../../lib/i18n'
import { statusSlug } from './slug'

type Identity = Pick<StatusPageInput, 'title' | 'slug'>
interface Props extends Identity {
  page?: StatusPage
  taken: boolean
  onChange: (changes: Partial<Identity>) => void
}

export function AddressFields({ title, slug, page, taken, onChange }: Props) {
  const { t } = useI18n()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const caret = useRef<number | null>(null)
  const [linked, setLinked] = useState(
    () => !page || (!page.published && page.slug === statusSlug(page.title)),
  )

  useLayoutEffect(() => {
    const position = caret.current
    caret.current = null
    if (position !== null && document.activeElement === input.current)
      input.current?.setSelectionRange(position, position)
  })

  useLayoutEffect(() => {
    if (taken) input.current?.focus()
  }, [taken])
  function editAddress(field: HTMLInputElement) {
    const value = field.value
    if (composing.current) {
      onChange({ slug: value })
      return
    }
    const next = statusSlug(value, true)
    if (next !== value && field.selectionStart !== null) {
      caret.current = statusSlug(value.slice(0, field.selectionStart), true).length
    }
    setLinked(!next)
    onChange({ slug: next })
  }
  const Icon = linked ? Link2 : Unlink2
  return (
    <div className="grid-fields">
      <Field label={t('页面标题', 'Page title')}>
        <Input
          required
          maxLength={100}
          pattern=".*\S.*"
          autoFocus
          value={title}
          onChange={(e) => {
            const title = e.target.value
            onChange(linked ? { title, slug: statusSlug(title) } : { title })
          }}
        />
      </Field>
      <div className="grid min-w-0 gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-medium" htmlFor={id}>
            {t('公开地址', 'Public address')}
          </label>
          <button
            type="button"
            role="switch"
            aria-checked={linked}
            className="row gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground aria-checked:text-[var(--chart)]"
            onClick={() => {
              if (!linked) onChange({ slug: statusSlug(title) })
              setLinked(!linked)
            }}
          >
            <Icon size={14} aria-hidden="true" />
            {t('跟随标题', 'Sync with title')}
          </button>
        </div>
        <div className="flex h-9 min-w-0 items-stretch rounded-md border border-input bg-muted focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
          <span className="flex items-center px-3 font-mono text-xs text-muted-foreground">
            /status/
          </span>
          <input
            ref={input}
            id={id}
            aria-invalid={taken}
            aria-describedby={taken ? id + '-error' : undefined}
            maxLength={statusSlugMaxLength}
            required
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-r-md border-l bg-background px-3 text-sm outline-none dark:bg-input/30"
            value={slug}
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={(event) => {
              composing.current = false
              editAddress(event.currentTarget)
            }}
            onChange={(event) => editAddress(event.currentTarget)}
            onBlur={(event) => {
              const final = statusSlug(event.currentTarget.value) || (linked ? statusSlug(title) : '')
              if (final !== slug) onChange({ slug: final })
            }}
          />
        </div>
        {taken && (
          <p className="text-xs text-destructive" role="alert" id={id + '-error'}>
            {t('这个公开地址已被占用，请更换。', 'This address is already in use. Choose another.')}
          </p>
        )}
        {title.trim() && !slug && (
          <span className="text-xs text-muted-foreground">
            {t('请输入英文或数字地址', 'Enter an address using letters or numbers')}
          </span>
        )}
        {page?.published && slug && statusSlug(slug) !== page.slug && (
          <span className="text-xs text-[var(--warn)]">
            {t('保存后原链接将失效', 'Saving will retire the previous link.')}
          </span>
        )}
      </div>
    </div>
  )
}
