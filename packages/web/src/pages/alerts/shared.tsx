import type { ReactNode } from 'react'
import { CheckBox, Field } from '../../components/common'
import { Input } from '../../components/ui/input'
export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="stack min-w-0 rounded-lg border p-4">
      <legend className="px-1.5 font-semibold">
        <span className="mr-2 inline-grid size-[21px] place-items-center rounded-full bg-tint text-xs text-[var(--chart)]">
          {n}
        </span>
        {title}
      </legend>
      {children}
    </fieldset>
  )
}
export function Choices<T extends string>({
  label,
  options,
  value,
  set,
}: {
  label: string
  options: { id: T; name: string; disabled?: boolean }[]
  value: T[]
  set: (ids: T[]) => void
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-[13px] font-medium">{label}</legend>
      <div className="flex max-h-36 flex-wrap gap-x-5 gap-y-3 overflow-auto py-0.5">
        {options.map((o) => (
          <CheckBox
            key={o.id}
            checked={value.includes(o.id)}
            disabled={o.disabled}
            onChange={(v) => set(v ? [...value, o.id] : value.filter((id) => id !== o.id))}
          >
            <span className="break-all">{o.name}</span>
          </CheckBox>
        ))}
      </div>
    </fieldset>
  )
}
export function Count({
  label,
  name,
  initial,
  min = 0,
  max = 31536000,
  hint,
}: {
  label: string
  name: string
  initial: number
  min?: number
  max?: number
  hint?: string
}) {
  return (
    <Field label={label} hint={hint}>
      <Input type="number" name={name} required min={min} max={max} defaultValue={initial} />
    </Field>
  )
}
