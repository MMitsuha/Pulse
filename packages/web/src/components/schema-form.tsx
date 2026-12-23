import { useState, useRef, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { fieldDefault, type Config, type Field as Spec } from '@pulse/types'
import { useI18n } from '../lib/i18n'
import { ApiError } from '../lib/api'
import { cn } from '../lib/utils'
import { Input } from './ui/input'
import { CheckBox, Field } from './common'

export function fieldDefaults(fields: Spec[], config: Config = {}) {
  return Object.fromEntries(
    fields
      .map((item) => [item.key, config[item.key] ?? fieldDefault(item, config)])
      .filter(([, value]) => value !== undefined),
  )
}
function visible(field: Spec, config: Config) {
  return !field.when || config[field.when.key] === field.when.value
}
export function fieldValues(fields: Spec[], values: Config): Config {
  const result: Config = {}
  for (const item of fields) {
    const value = values[item.key]
    if (!visible(item, values) || value === undefined || value === '') continue
    if (item.type === 'json' && typeof value === 'string') {
      try {
        result[item.key] = JSON.parse(value)
      } catch {
        throw new ApiError(400, 'invalid_json', item.key)
      }
    } else result[item.key] = item.type === 'number' ? Number(value) : value
  }
  return result
}
export function SchemaForm({
  fields,
  values,
  set,
  stored = [],
  clear = [],
  onClear,
  control,
}: {
  control?: ReactNode
  fields: Spec[]
  values: Config
  set: (v: Config) => void
  stored?: string[]
  clear?: string[]
  onClear?: (keys: string[]) => void
}) {
  const { t, lang } = useI18n()
  const edited = useRef(new Set<string>())
  const [expanded, setExpanded] = useState(false)
  const advanced = fields.filter((f) => f.advanced)
  const summary = advanced
    .filter((f) => f.type === 'select' && values[f.key])
    .map((f) => String(values[f.key]))
    .join(' · ')
  const render = (field: Spec) => {
    const value = values[field.key]
    const change = (next: unknown) => {
      edited.current.add(field.key)
      const updated = { ...values, [field.key]: next }
      for (const item of fields) {
        if (item.defaultWhen?.key !== field.key || edited.current.has(item.key)) continue
        if (values[item.key] !== fieldDefault(item, values)) continue
        updated[item.key] = fieldDefault(item, updated)
      }
      set(updated)
    }
    const saved = stored.includes(field.key) && !clear.includes(field.key)
    const text =
      value === undefined
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value, null, 2)
          : String(value)
    const attrs = {
      value: text,
      required: field.required && !saved,
      placeholder: saved ? t('留空保留原值', 'Leave blank to keep') : field.placeholder,
      title: field.description?.[lang],
      autoComplete: 'off',
    }
    const wide =
      field.type === 'json' || field.type === 'textarea' || field.key === 'url' || fields.length === 1
    if (field.type === 'boolean')
      return (
        <div key={field.key} className="grid gap-1.5 self-center">
          <CheckBox checked={!!value} onChange={change}>
            {field.label[lang]}
          </CheckBox>
          {field.description && <span className="subtle">{field.description[lang]}</span>}
        </div>
      )
    return (
      <div className={cn('min-w-0', wide && 'sm:col-span-2')} key={field.key}>
        <Field
          label={field.label[lang]}
          hint={field.destination ? undefined : field.description?.[lang]}
        >
          {field.type === 'select' ? (
            <select
              className="control"
              value={text}
              required={attrs.required}
              onChange={(e) => change(e.target.value)}
            >
              {!text && <option value="">—</option>}
              {field.options?.map((option) => (
                <option value={option.value} key={option.value}>
                  {option.label[lang]}
                </option>
              ))}
            </select>
          ) : field.type === 'textarea' || field.type === 'json' ? (
            <textarea
              {...attrs}
              spellCheck={false}
              className="control min-h-20 font-mono text-xs"
              onChange={(e) => change(e.target.value)}
            />
          ) : (
            <Input
              {...attrs}
              type={
                field.type === 'number'
                  ? 'number'
                  : field.type === 'secret' && field.key !== 'url'
                    ? 'password'
                    : 'text'
              }
              min={field.min}
              max={field.max}
              spellCheck={false}
              onChange={(e) => change(e.target.value)}
            />
          )}
        </Field>
        {stored.includes(field.key) && !field.required && onClear && (
          <div className="mt-1.5">
            <CheckBox
              checked={clear.includes(field.key)}
              onChange={(checked) =>
                onClear(checked ? [...clear, field.key] : clear.filter((k) => k !== field.key))
              }
            >
              {t('清除已保存的值', 'Clear saved value')}
            </CheckBox>
          </div>
        )}
      </div>
    )
  }
  return fields.length > 0 ? (
    <div className="grid-fields">
      {fields.filter((f) => visible(f, values) && !advanced.includes(f)).map(render)}
      {(advanced.length > 0 || control) && (
        <div className="sm:col-span-2">
          <div className="spread">
            {advanced.length > 0 && (
              <button
                type="button"
                aria-expanded={expanded}
                className="row group text-[13px] font-medium hover:text-[var(--chart)]"
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronDown className="size-4 -rotate-90 group-aria-expanded:rotate-0" />
                {t('更多配置', 'More options')}
                {!expanded && summary && (
                  <span className="font-normal text-muted-foreground">{summary}</span>
                )}
              </button>
            )}
            {control}
          </div>
          {expanded && (
            <div className="grid-fields mt-4">
              {advanced.filter((f) => visible(f, values)).map(render)}
            </div>
          )}
        </div>
      )}
    </div>
  ) : null
}
